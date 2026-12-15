import { Router } from 'express';
import { AuthRequest, authenticate, tenantScope, requireTenant, requireRole } from '../middleware/auth';
import pool from '../db/connection';
import { encrypt, decrypt } from '../utils/crypto';
import auditLog from '../utils/audit';
import { INTEGRATIONS } from '../config/integrations';
import { getWhatsAppService } from '../services/whatsapp';
import { getEmailService } from '../services/email';
import { SmsService } from '../services/sms';

const router = Router();
router.use(authenticate);
router.use(tenantScope);
router.use(requireTenant);

// Get tenant + settings
router.get('/', async (req: AuthRequest, res) => {
  try {
    const tenantId = (req as any).tenantId;
    const tenantRes = await pool.query('SELECT * FROM tenants WHERE id = $1', [tenantId]);
    const settingsRes = await pool.query('SELECT * FROM tenant_settings WHERE tenant_id = $1', [tenantId]);

    const tenant = tenantRes.rows[0];
    const settings = settingsRes.rows[0] || {};

    // Mask secrets
    if (settings.whatsapp_api_key) settings.whatsapp_api_key = '***encrypted***';
    if (settings.whatsapp_access_token) settings.whatsapp_access_token = '***encrypted***';
    if (settings.smtp_password) settings.smtp_password = '***encrypted***';
    if (settings.ai_api_key) settings.ai_api_key = '***encrypted***';
    if (settings.sms_api_key) settings.sms_api_key = '***encrypted***';
    if (settings.sms_api_secret) settings.sms_api_secret = '***encrypted***';

    res.json({ tenant, settings });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// Update tenant branding
router.put('/tenant', async (req: AuthRequest, res) => {
  try {
    const tenantId = (req as any).tenantId;
    const { name, logo_url, primary_color, secondary_color, website_url, industry, timezone, locale } = req.body;

    const result = await pool.query(
      `UPDATE tenants SET name=COALESCE($1,name), logo_url=COALESCE($2,logo_url), primary_color=COALESCE($3,primary_color),
       secondary_color=COALESCE($4,secondary_color), website_url=COALESCE($5,website_url), industry=COALESCE($6,industry),
       timezone=COALESCE($7,timezone), locale=COALESCE($8,locale), updated_at=NOW()
       WHERE id = $9 RETURNING *`,
      [name, logo_url, primary_color, secondary_color, website_url, industry, timezone, locale, tenantId]
    );

    await auditLog({ tenantId, userId: req.user!.id, action: 'settings.tenant_updated', entityType: 'tenant', entityId: tenantId });
    res.json(result.rows[0]);
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// Update settings
router.put('/config', async (req: AuthRequest, res) => {
  try {
    const tenantId = (req as any).tenantId;
    const fields = req.body;

    // Encrypt secrets (skip the mask, and skip empty values that mean "keep the saved one")
    const secretFields = ['whatsapp_api_key', 'whatsapp_access_token', 'smtp_password', 'ai_api_key', 'sms_api_key', 'sms_api_secret'];
    for (const key of secretFields) {
      const value = fields[key];
      if (typeof value !== 'string') continue;
      if (value === '' || value === '***encrypted***') {
        delete fields[key];
      } else {
        fields[key] = encrypt(value);
      }
    }

    const allowed = ['whatsapp_provider', 'whatsapp_instance_name', 'whatsapp_api_url', 'whatsapp_api_key', 'whatsapp_phone_number',
      'whatsapp_webhook_secret', 'whatsapp_connection_type', 'whatsapp_phone_number_id', 'whatsapp_access_token',
      'whatsapp_verify_token', 'email_provider', 'smtp_host', 'smtp_port', 'smtp_user', 'smtp_password',
      'smtp_from_name', 'smtp_from_email', 'smtp_secure', 'sms_provider', 'sms_api_key', 'sms_api_secret', 'sms_from',
      'sms_enabled', 'ai_provider', 'ai_api_url', 'ai_api_key', 'ai_model',
      'ai_system_prompt', 'ai_knowledge_base_id', 'ai_temperature', 'ai_max_tokens', 'followup_rules',
      'business_hours', 'welcome_message', 'optout_keywords'];

    const sets: string[] = [];
    const params: any[] = [];
    let idx = 1;

    for (const key of allowed) {
      if (fields[key] !== undefined) {
        sets.push(`${key} = $${idx++}`);
        params.push(fields[key]);
      }
    }

    if (sets.length === 0) return res.status(400).json({ error: 'No fields' });

    params.push(tenantId);
    const result = await pool.query(
      `UPDATE tenant_settings SET ${sets.join(', ')}, updated_at = NOW() WHERE tenant_id = $${idx} RETURNING *`,
      params
    );

    // Mask secrets in response
    const s = result.rows[0];
    if (s) {
      if (s.whatsapp_api_key) s.whatsapp_api_key = '***encrypted***';
      if (s.whatsapp_access_token) s.whatsapp_access_token = '***encrypted***';
      if (s.smtp_password) s.smtp_password = '***encrypted***';
      if (s.ai_api_key) s.ai_api_key = '***encrypted***';
      if (s.sms_api_key) s.sms_api_key = '***encrypted***';
      if (s.sms_api_secret) s.sms_api_secret = '***encrypted***';
    }

    await auditLog({ tenantId, userId: req.user!.id, action: 'settings.config_updated', entityType: 'tenant_settings', entityId: tenantId });
    res.json(s);
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// Ready-made integration choices (WhatsApp, email, SMS)
router.get('/integrations', async (req: AuthRequest, res) => {
  const tenantId = (req as any).tenantId;
  // Meta and other providers must reach this URL from the internet.
  const base = (process.env.BASE_URL || `${req.protocol}://${req.get('host')}`).replace(/\/$/, '');
  res.json({
    channels: INTEGRATIONS,
    webhooks: {
      whatsapp: `${base}/api/webhooks/whatsapp/${tenantId}`,
    },
  });
});

// Test one channel with the saved settings. Body: { to?: string }
router.post('/test/:channel', async (req: AuthRequest, res) => {
  const tenantId = (req as any).tenantId;
  const channel = req.params.channel;
  const to = String(req.body?.to || '').trim();

  try {
    const settings = await getTenantSettings(tenantId);
    if (!settings) return res.status(400).json({ error: 'Save the settings first, then test.' });

    if (channel === 'whatsapp') {
      const service = await getWhatsAppService(tenantId);
      if (!service) {
        return res.status(400).json({ error: 'WhatsApp is not configured yet. Fill the fields and save.' });
      }
      const status = await service.getStatus();
      if (status.state === 'error' || status.error) {
        return res.status(502).json({ error: status.error || 'The credentials were refused.' });
      }
      if (status.state === 'close') {
        return res.status(400).json({ error: 'The WhatsApp instance is not linked. Scan the QR code in Evolution API, then test again.' });
      }
      if (!to) {
        return res.status(400).json({ error: 'Enter the phone number that should get the test message, with the country code. Example: +256700000000. No message was sent.' });
      }
      const sent = await service.sendText(to, 'Test message from your lead platform. WhatsApp works.');
      const isMeta = (settings.whatsapp_provider || 'evolution') === 'meta_cloud';
      // Meta returns a message id when it accepts the message. Without an id, nothing was sent.
      const messageId = sent?.messages?.[0]?.id;
      if (isMeta && !messageId) {
        return res.status(502).json({ error: `Meta did not accept the message: ${JSON.stringify(sent).slice(0, 300)}` });
      }
      await auditLog({ tenantId, userId: req.user!.id, action: 'settings.integration_tested', entityType: 'tenant_settings', entityId: tenantId, details: { channel, to, messageId } });
      return res.json({
        ok: true,
        state: status.state,
        messageId,
        sendingNumber: status.display_phone_number,
        message: isMeta
          ? `Meta accepted the message to ${to} from ${status.display_phone_number || 'your WhatsApp number'}. Open WhatsApp on that phone to see it. Message id ${messageId}.`
          : `Test message sent to ${to}.`,
      });
    }

    if (channel === 'email') {
      const service = await getEmailService(tenantId);
      if (!service) {
        return res.status(400).json({ error: 'Email is not configured yet. Fill the fields and save.' });
      }
      await service.verify();
      if (to) {
        await service.sendEmail(to, 'Lead platform test', '<p>This is a test message. Your email settings work.</p>');
      }
      await auditLog({ tenantId, userId: req.user!.id, action: 'settings.integration_tested', entityType: 'tenant_settings', entityId: tenantId, details: { channel } });
      return res.json({
        ok: true,
        message: to ? `Test email sent to ${to}.` : 'The mail server accepted the login.',
      });
    }

    if (channel === 'sms') {
      if (!settings.sms_provider || !settings.sms_from) {
        return res.status(400).json({ error: 'Choose an SMS provider and set the sender number first.' });
      }
      const service = new SmsService(settings);
      if (!to) {
        return res.status(400).json({ error: 'Enter a phone number to receive the test SMS.' });
      }
      await service.send(to, 'Test message from your lead platform. SMS works.');
      await auditLog({ tenantId, userId: req.user!.id, action: 'settings.integration_tested', entityType: 'tenant_settings', entityId: tenantId, details: { channel } });
      return res.json({ ok: true, message: `Test SMS sent to ${to}.` });
    }

    return res.status(400).json({ error: 'Unknown channel. Use whatsapp, email or sms.' });
  } catch (err: any) {
    const detail = err.response?.data?.message || err.response?.data?.error?.message || err.message;
    res.status(502).json({ error: detail || 'The test failed.' });
  }
});

// Get users for tenant
router.get('/users', async (req: AuthRequest, res) => {
  try {
    const tenantId = (req as any).tenantId;
    const result = await pool.query(
      'SELECT id, email, first_name, last_name, phone, role, is_active, last_login_at, created_at FROM users WHERE tenant_id = $1 ORDER BY created_at',
      [tenantId]
    );
    res.json(result.rows);
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// Get decrypted settings (internal use)
export async function getTenantSettings(tenantId: string) {
  const result = await pool.query('SELECT * FROM tenant_settings WHERE tenant_id = $1', [tenantId]);
  const settings = result.rows[0];
  if (settings) {
    if (settings.whatsapp_api_key) {
      try { settings.whatsapp_api_key = decrypt(settings.whatsapp_api_key); } catch (e) { /* keep as is */ }
    }
    if (settings.smtp_password) {
      try { settings.smtp_password = decrypt(settings.smtp_password); } catch (e) { /* keep as is */ }
    }
    if (settings.ai_api_key) {
      try { settings.ai_api_key = decrypt(settings.ai_api_key); } catch (e) { /* keep as is */ }
    }
    if (settings.whatsapp_access_token) {
      try { settings.whatsapp_access_token = decrypt(settings.whatsapp_access_token); } catch (e) { /* keep as is */ }
    }
    if (settings.sms_api_key) {
      try { settings.sms_api_key = decrypt(settings.sms_api_key); } catch (e) { /* keep as is */ }
    }
    if (settings.sms_api_secret) {
      try { settings.sms_api_secret = decrypt(settings.sms_api_secret); } catch (e) { /* keep as is */ }
    }
  }
  return settings;
}

export default router;
