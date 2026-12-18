import { Router } from 'express';
import { z } from 'zod';
import { AuthRequest, authenticate, tenantScope, requireTenant, requireRole } from '../middleware/auth';
import config from '../config';
import pool from '../db/connection';
import { encrypt } from '../utils/crypto';
import auditLog from '../utils/audit';
import { INTEGRATIONS } from '../config/integrations';
import { getWhatsAppService } from '../services/whatsapp-client';
import { getEmailService } from '../services/email';
import { SmsService } from '../services/sms';
import {
  getTenantSettings,
  maskSecrets,
  MASKED_SECRET,
  SECRET_FIELDS,
} from '../services/tenant-settings';
import { normalizeFollowUpRules } from '../services/followup';
import { getAIResponse, testAiProvider, getAiUsageToday } from '../services/ai';
import { AI_PROVIDER_PRESETS, anyPlatformFreeKey, platformFreeChain } from '../config/ai-providers';
import { normalizeBotRules, normalizeCollectFields, normalizeHandoffKeywords } from '../utils/bot-config';
import { parseBody } from '../utils/validation';
import { getMetaOAuthConfig, getEvolutionTarget } from '../services/platform-config';

const router = Router();
router.use(authenticate);
router.use(tenantScope);
router.use(requireTenant);

// Get tenant + settings (secrets are masked)
router.get('/', async (req: AuthRequest, res) => {
  try {
    const tenantId = (req as any).tenantId;
    const tenantRes = await pool.query('SELECT * FROM tenants WHERE id = $1', [tenantId]);
    const settingsRes = await pool.query('SELECT * FROM tenant_settings WHERE tenant_id = $1', [tenantId]);

    const tenant = tenantRes.rows[0];
    const settings = maskSecrets(settingsRes.rows[0] || {});

    res.json({ tenant, settings });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

const tenantSchema = z.object({
  name: z.string().trim().min(1).max(255).optional(),
  logo_url: z.string().trim().max(2048).nullable().optional(),
  primary_color: z.string().trim().regex(/^#[0-9a-fA-F]{3,8}$/, 'Use a hex colour like #25D366').optional(),
  secondary_color: z.string().trim().regex(/^#[0-9a-fA-F]{3,8}$/, 'Use a hex colour like #128C7E').optional(),
  website_url: z.string().trim().max(2048).nullable().optional(),
  industry: z.string().trim().max(100).nullable().optional(),
  timezone: z.string().trim().max(50).optional(),
  locale: z.string().trim().max(10).optional(),
});

// Update tenant branding
router.put('/tenant', requireRole('admin'), async (req: AuthRequest, res) => {
  const parsed = parseBody(tenantSchema, req.body);
  if (!parsed.ok) return res.status(400).json({ error: parsed.error });
  try {
    const tenantId = (req as any).tenantId;
    const d = parsed.data;
    const result = await pool.query(
      `UPDATE tenants SET
         name = COALESCE($1, name),
         logo_url = COALESCE($2, logo_url),
         primary_color = COALESCE($3, primary_color),
         secondary_color = COALESCE($4, secondary_color),
         website_url = COALESCE($5, website_url),
         industry = COALESCE($6, industry),
         timezone = COALESCE($7, timezone),
         locale = COALESCE($8, locale),
         updated_at = NOW()
       WHERE id = $9 RETURNING *`,
      [
        d.name,
        d.logo_url === '' ? null : d.logo_url,
        d.primary_color,
        d.secondary_color,
        d.website_url === '' ? null : d.website_url,
        d.industry === '' ? null : d.industry,
        d.timezone,
        d.locale,
        tenantId,
      ]
    );

    await auditLog({ tenantId, userId: req.user!.id, action: 'settings.tenant_updated', entityType: 'tenant', entityId: tenantId });
    res.json(result.rows[0]);
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

const configSchema = z.object({
  whatsapp_provider: z.string().trim().max(30).optional(),
  whatsapp_instance_name: z.string().trim().max(100).optional(),
  whatsapp_api_url: z.string().trim().max(2048).optional(),
  whatsapp_api_key: z.string().max(4000).optional(),
  whatsapp_phone_number: z.string().trim().max(30).optional(),
  whatsapp_webhook_secret: z.string().max(500).optional(),
  whatsapp_connection_type: z.enum(['cloud_api', 'baileys']).optional(),
  whatsapp_phone_number_id: z.string().trim().max(100).optional(),
  whatsapp_waba_id: z.string().trim().max(50).optional(),
  whatsapp_access_token: z.string().max(4000).optional(),
  whatsapp_verify_token: z.string().trim().max(100).optional(),
  email_provider: z.string().trim().max(30).optional(),
  smtp_host: z.string().trim().max(255).optional(),
  smtp_port: z.coerce.number().int().min(1).max(65535).optional(),
  smtp_user: z.string().trim().max(255).optional(),
  smtp_password: z.string().max(1000).optional(),
  smtp_from_name: z.string().trim().max(100).optional(),
  smtp_from_email: z.string().trim().max(255).optional(),
  smtp_secure: z.boolean().optional(),
  sms_provider: z.string().trim().max(30).optional(),
  sms_api_key: z.string().max(1000).optional(),
  sms_api_secret: z.string().max(2048).optional(),
  sms_from: z.string().trim().max(30).optional(),
  sms_enabled: z.boolean().optional(),
  ai_provider: z.enum(['openai', 'dify', 'ollama', 'custom', 'groq', 'openrouter', 'gemini', 'lmstudio']).optional(),
  ai_api_url: z.string().trim().max(2048).optional(),
  ai_api_key: z.string().max(1000).optional(),
  ai_model: z.string().trim().max(100).optional(),
  ai_system_prompt: z.string().max(8000).optional(),
  ai_knowledge_base_id: z.string().trim().max(100).optional(),
  ai_temperature: z.coerce.number().min(0).max(2).optional(),
  ai_max_tokens: z.coerce.number().int().min(50).max(4000).optional(),
  bot_assistant_name: z.string().trim().max(100).optional(),
  bot_tone: z.enum(['friendly', 'professional', 'playful', 'formal', 'concise']).optional(),
  bot_language: z.string().trim().max(60).optional(),
  bot_about: z.string().trim().max(3000).optional(),
  bot_services: z.string().trim().max(3000).optional(),
  bot_mode: z.enum(['guided', 'conversational']).optional(),
  bot_extract_enabled: z.boolean().optional(),
  bot_voice_replies: z.boolean().optional(),
  bot_handoff_keywords: z.array(z.string().trim().min(1).max(50)).max(30).optional(),
  bot_rules: z
    .array(
      z.object({
        keyword: z.string().trim().max(80),
        response: z.string().max(1000).optional(),
        action: z.enum(['none', 'handoff', 'requirements']).optional(),
        enabled: z.boolean().optional(),
      })
    )
    .max(50)
    .optional(),
  bot_collect_fields: z
    .array(
      z.object({
        key: z.string().trim().max(50),
        label: z.string().trim().max(80),
        prompt: z.string().trim().max(300).optional(),
        enabled: z.boolean().optional(),
      })
    )
    .max(12)
    .optional(),
  followup_rules: z.any().optional(),
  business_hours: z.any().optional(),
  welcome_message: z.string().max(3000).optional(),
  optout_keywords: z.array(z.string().trim().min(1).max(50)).max(30).optional(),
});

// Update settings
router.put('/config', requireRole('admin'), async (req: AuthRequest, res) => {
  const parsed = parseBody(configSchema, req.body);
  if (!parsed.ok) return res.status(400).json({ error: parsed.error });
  try {
    const tenantId = (req as any).tenantId;
    const fields: Record<string, any> = { ...parsed.data };

    // Encrypt secrets. Empty values and the mask mean "keep the saved value".
    for (const key of SECRET_FIELDS) {
      const value = fields[key];
      if (value === undefined) continue;
      if (typeof value !== 'string' || value === '' || value === MASKED_SECRET) {
        delete fields[key];
      } else {
        fields[key] = encrypt(value);
      }
    }

    if (fields.followup_rules !== undefined) {
      fields.followup_rules = normalizeFollowUpRules(fields.followup_rules);
    }
    if (fields.optout_keywords !== undefined) {
      fields.optout_keywords = Array.from(
        new Set((fields.optout_keywords as string[]).map((k) => k.trim().toLowerCase()).filter(Boolean))
      );
    }
    if (fields.bot_rules !== undefined) {
      fields.bot_rules = normalizeBotRules(fields.bot_rules);
    }
    if (fields.bot_collect_fields !== undefined) {
      fields.bot_collect_fields = normalizeCollectFields(fields.bot_collect_fields);
    }
    if (fields.bot_handoff_keywords !== undefined) {
      fields.bot_handoff_keywords = normalizeHandoffKeywords(fields.bot_handoff_keywords);
    }

    const allowed = [
      'whatsapp_provider', 'whatsapp_instance_name', 'whatsapp_api_url', 'whatsapp_api_key', 'whatsapp_phone_number',
      'whatsapp_webhook_secret', 'whatsapp_connection_type', 'whatsapp_phone_number_id', 'whatsapp_waba_id', 'whatsapp_access_token',
      'whatsapp_verify_token', 'email_provider', 'smtp_host', 'smtp_port', 'smtp_user', 'smtp_password',
      'smtp_from_name', 'smtp_from_email', 'smtp_secure', 'sms_provider', 'sms_api_key', 'sms_api_secret', 'sms_from',
      'sms_enabled', 'ai_provider', 'ai_api_url', 'ai_api_key', 'ai_model',
      'ai_system_prompt', 'ai_knowledge_base_id', 'ai_temperature', 'ai_max_tokens', 'followup_rules',
      'bot_assistant_name', 'bot_tone', 'bot_language', 'bot_about', 'bot_services', 'bot_mode',
      'bot_extract_enabled', 'bot_voice_replies', 'bot_handoff_keywords', 'bot_rules', 'bot_collect_fields',
      'business_hours', 'welcome_message', 'optout_keywords',
    ];

    const sets: string[] = [];
    const params: any[] = [];
    let idx = 1;

    for (const key of allowed) {
      if (fields[key] !== undefined) {
        sets.push(`${key} = $${idx++}`);
        params.push(fields[key]);
      }
    }

    if (sets.length === 0) return res.status(400).json({ error: 'No fields to update' });

    params.push(tenantId);
    const result = await pool.query(
      `UPDATE tenant_settings SET ${sets.join(', ')}, updated_at = NOW() WHERE tenant_id = $${idx} RETURNING *`,
      params
    );

    await auditLog({
      tenantId,
      userId: req.user!.id,
      action: 'settings.config_updated',
      entityType: 'tenant_settings',
      entityId: tenantId,
      details: { fields: Object.keys(fields) },
    });
    res.json(maskSecrets(result.rows[0]));
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// Ready-made integration choices (WhatsApp, email, SMS)
router.get('/integrations', async (req: AuthRequest, res) => {
  const tenantId = (req as any).tenantId;
  // Meta and other providers must reach this URL from the internet.
  const base = (config.baseUrl || `${req.protocol}://${req.get('host')}`).replace(/\/$/, '');
  const metaOAuthCfg = await getMetaOAuthConfig().catch(() => ({
    appId: config.metaAppId || '',
    appSecret: config.metaAppSecret || '',
    configId: config.metaEmbeddedConfigId || '',
    secretSaved: Boolean(config.metaAppSecret),
  }));
  const evoTarget = await getEvolutionTarget().catch(() => ({ url: config.evolutionUrl, key: config.evolutionApiKey }));
  res.json({
    channels: INTEGRATIONS,
    webhooks: {
      whatsapp: `${base}/api/webhooks/whatsapp/${tenantId}`,
    },
    platform: {
      evolution: Boolean(evoTarget.url && evoTarget.key),
      googleOAuth: Boolean(config.googleClientId && config.googleClientSecret),
      microsoftOAuth: Boolean(config.microsoftClientId && config.microsoftClientSecret),
      metaOAuth: Boolean(metaOAuthCfg.appId && metaOAuthCfg.appSecret && metaOAuthCfg.configId),
      metaAppId: metaOAuthCfg.appId || '',
      metaEmbeddedConfigId: metaOAuthCfg.configId || '',
      metaSecretSaved: metaOAuthCfg.secretSaved,
      metaConfigEditable: req.user?.role === 'super_admin',
    },
  });
});

// AI provider presets (free tiers + local runtimes) for the Assistant studio.
router.get('/ai-providers', async (_req: AuthRequest, res) => {
  const platformEnv = {
    groqApiKey: config.groqApiKey,
    openRouterApiKey: config.openRouterApiKey,
    geminiApiKey: config.geminiApiKey,
    preferred: config.aiFreeProvider,
    modelOverride: config.aiFreeModel,
  };
  const chain = platformFreeChain(platformEnv);
  res.json({
    presets: AI_PROVIDER_PRESETS,
    platformFree: {
      available: anyPlatformFreeKey(platformEnv),
      preferred: config.aiFreeProvider || null,
      chain,
    },
  });
});

// Today's AI usage for this workspace (platform-fairness metering).
router.get('/ai-usage', requireRole('admin', 'sales_manager'), async (req: AuthRequest, res) => {
  try {
    const tenantId = (req as any).tenantId;
    const used = await getAiUsageToday(tenantId);
    const limit = config.aiPlatformDailyLimit;
    res.json({
      ...used,
      limit,
      remaining: limit > 0 ? Math.max(0, limit - used.requests) : null,
    });
  } catch (err: any) {
    res.status(500).json({ error: err.message || 'Could not load AI usage.' });
  }
});

// Platform readiness checklist for the workspace owner (public-launch setup).
router.get('/readiness', requireRole('admin'), async (_req: AuthRequest, res) => {
  const evoTarget = await getEvolutionTarget().catch(() => ({ url: config.evolutionUrl, key: config.evolutionApiKey }));
  res.json({
    googleAuth: Boolean(config.googleClientId && config.googleClientSecret),
    firebaseProject: config.firebaseProjectId,
    microsoftOAuth: Boolean(config.microsoftClientId && config.microsoftClientSecret),
    stripePayments: Boolean(config.stripeSecretKey),
    stripeWebhook: Boolean(config.stripeWebhookSecret),
    platformSmtp: Boolean(process.env.SMTP_HOST && process.env.SMTP_USER && process.env.SMTP_PASSWORD),
    freeAi:
      anyPlatformFreeKey({
        groqApiKey: config.groqApiKey,
        openRouterApiKey: config.openRouterApiKey,
        geminiApiKey: config.geminiApiKey,
      }) || Boolean(config.platformOllamaUrl),
    publicBaseUrl: Boolean(config.baseUrl),
    managedEvolution: Boolean(evoTarget.url && evoTarget.key),
  });
});

// Preview the AI assistant with a test message. Nothing is sent to WhatsApp and
// no lead is created; the reply uses the saved AI settings and business context.
const aiTestSchema = z.object({ message: z.string().trim().min(1).max(1000) });

router.post('/ai/test', requireRole('admin', 'sales_manager'), async (req: AuthRequest, res) => {
  const parsed = parseBody(aiTestSchema, req.body);
  if (!parsed.ok) return res.status(400).json({ error: parsed.error });
  try {
    const tenantId = (req as any).tenantId;
    const settings = await getTenantSettings(tenantId);
    if (!settings) return res.status(400).json({ error: 'Save your AI settings first, then test.' });
    let meta: { provider: string | null; model: string | null; latencyMs: number } = { provider: null, model: null, latencyMs: 0 };
    const reply = await getAIResponse({
      tenantId,
      lead: { id: 'test-chat', full_name: 'Test Visitor', status: 'qualified' },
      conversationId: null,
      userMessage: parsed.data.message,
      settings,
      onResult: (m) => { meta = m; },
    });
    return res.json({ reply, provider: meta.provider, model: meta.model, latencyMs: meta.latencyMs, latency_ms: meta.latencyMs });
  } catch (err: any) {
    return res.status(500).json({ error: err.message || 'The test chat failed.' });
  }
});

const aiTestProviderSchema = z.object({
  provider: z.string().trim().max(30).optional(),
  apiKey: z.string().max(4000).optional(),
  baseUrl: z.string().trim().max(2048).optional(),
  model: z.string().trim().max(200).optional(),
});

// Verify a provider/key from the form (or the saved/platform fallback chain)
// without saving anything.
router.post('/ai/test-provider', requireRole('admin', 'sales_manager'), async (req: AuthRequest, res) => {
  const parsed = parseBody(aiTestProviderSchema, req.body || {});
  if (!parsed.ok) return res.status(400).json({ error: parsed.error });
  try {
    const tenantId = (req as any).tenantId;
    const settings = (await getTenantSettings(tenantId)) || {};
    const result = await testAiProvider(parsed.data, settings);
    await auditLog({
      tenantId,
      userId: req.user!.id,
      action: 'settings.ai_provider_tested',
      entityType: 'tenant_settings',
      entityId: tenantId,
      details: { provider: result.provider, model: result.model },
    });
    return res.json({ ok: true, ...result });
  } catch (err: any) {
    const detail =
      err?.response?.data?.error?.message || err?.response?.data?.error || err?.message || 'The provider test failed.';
    return res.status(502).json({ error: typeof detail === 'string' ? detail.slice(0, 400) : 'The provider test failed.' });
  }
});

// Test one channel with the saved settings. Body: { to?: string }
router.post('/test/:channel', requireRole('admin', 'sales_manager'), async (req: AuthRequest, res) => {
  const tenantId = (req as any).tenantId;
  const channel = req.params.channel;
  const to = String(req.body?.to || '').trim();
  if (to.length > 255) return res.status(400).json({ error: 'Test destination is too long.' });
  if (channel === 'whatsapp') {
    // Send a free-form test only if it still has the 24-hour window available;
    // sendText will surface Meta's error clearly otherwise.
  }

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
      const messageId = sent?.messages?.[0]?.id || sent?.key?.id || null;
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
        await service.sendEmail(to, 'Halo Halo test', '<p>This is a test message. Your email settings work.</p>');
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
    const detail = err.response?.data?.message || err.response?.data?.error?.message || err.response?.data?.error || err.message;
    res.status(502).json({ error: typeof detail === 'string' ? detail : 'The test failed.' });
  }
});

// Get users for tenant (kept for compatibility; /api/users also lists the team)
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

export { getTenantSettings };

export default router;
