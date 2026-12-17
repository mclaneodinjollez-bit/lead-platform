import { Router, Request, Response } from 'express';
import axios from 'axios';
import crypto from 'crypto';
import jwt from 'jsonwebtoken';
import { z } from 'zod';
import config from '../config';
import pool from '../db/connection';
import { AuthRequest, authenticate, tenantScope, requireTenant, requireRole } from '../middleware/auth';
import { findProvider } from '../config/integrations';
import { encrypt } from '../utils/crypto';
import auditLog from '../utils/audit';
import { parseBody } from '../utils/validation';
import { getMetaOAuthConfig, saveMetaOAuthConfig, getEvolutionTarget, saveEvolutionTarget } from '../services/platform-config';
import { getTenantSettings } from '../services/tenant-settings';
import {
  WhatsAppService,
  normalizeQrResponse,
  ownerPhoneNumber,
  providerErrorMessage,
  classifyEvolutionCheckError,
  extractWabaFromDebugToken,
  pickPhoneNumberId,
  META_GRAPH_VERSION,
} from '../services/whatsapp-client';
import { EmailService } from '../services/email';
import {
  buildOAuthUrl,
  exchangeOAuthCode,
  getEmailOAuthConfig,
  oauthRedirectUri,
} from '../services/email-oauth';

const router = Router();

function publicBaseUrl(req: Request): string {
  const configured = (config.baseUrl || '').replace(/\/$/, '');
  if (configured) return configured;
  return `${req.protocol}://${req.get('host')}`.replace(/\/$/, '');
}

function randomToken(bytes = 24): string {
  return crypto.randomBytes(bytes).toString('hex');
}

function escapeHtml(value: any): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

// Update tenant_settings with only the column names chosen in this file.
async function updateTenantSettings(tenantId: string, fields: Record<string, any>) {
  const keys = Object.keys(fields);
  if (keys.length === 0) return null;
  const exists = await pool.query('SELECT 1 FROM tenant_settings WHERE tenant_id = $1', [tenantId]);
  if (exists.rows.length === 0) {
    await pool.query('INSERT INTO tenant_settings (tenant_id) VALUES ($1) ON CONFLICT (tenant_id) DO NOTHING', [tenantId]);
  }
  const sets = keys.map((key, i) => `${key} = $${i + 1}`);
  const values = keys.map((key) => fields[key]);
  values.push(tenantId);
  const result = await pool.query(
    `UPDATE tenant_settings SET ${sets.join(', ')}, updated_at = NOW() WHERE tenant_id = $${keys.length + 1} RETURNING *`,
    values
  );
  return result.rows[0];
}

function errorDetail(err: any, fallback: string): string {
  const data = err?.response?.data;
  const detail =
    data?.error_description ||
    data?.error?.message ||
    (typeof data?.error === 'string' ? data.error : '') ||
    data?.message ||
    err?.message ||
    fallback;
  return String(detail).slice(0, 400);
}

function tenantNameFromRow(row: any): string {
  return String(row?.name || '').trim() || 'Sales Team';
}

// Returns a tiny page that tells the Settings window the result and closes itself.
function oauthResultHtml(ok: boolean, message: string, channel: 'email' | 'whatsapp' = 'email'): string {
  const frontend = String(config.frontendUrl || '').split(',')[0].trim().replace(/\/$/, '');
  const settingsUrl = frontend ? `${frontend}/settings` : '/settings';
  const payload = JSON.stringify({
    type: 'integration-oauth',
    channel,
    ok,
    error: ok ? null : message,
  }).replace(/</g, '\\u003c');
  const title = ok ? 'Connected' : 'Could not connect';
  const hint = ok
    ? 'You can close this window and return to Settings.'
    : 'Close this window and try again in Settings.';

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${escapeHtml(title)}</title>
  <style>
    body { margin: 0; min-height: 100vh; display: grid; place-items: center; background: #f8fafc; color: #0f172a; font-family: system-ui, -apple-system, "Segoe UI", sans-serif; }
    main { width: min(420px, calc(100vw - 32px)); background: #fff; border: 1px solid #e2e8f0; border-radius: 16px; padding: 28px; text-align: center; box-shadow: 0 10px 30px rgba(15, 23, 42, 0.08); }
    .icon { width: 48px; height: 48px; margin: 0 auto 14px; border-radius: 999px; display: grid; place-items: center; font-size: 24px; background: ${ok ? '#dcfce7' : '#fee2e2'}; color: ${ok ? '#047857' : '#b91c1c'}; }
    h1 { font-size: 20px; margin: 0 0 8px; }
    p { margin: 0; color: #475569; font-size: 14px; line-height: 1.5; word-break: break-word; }
    a { display: inline-block; margin-top: 16px; color: #047857; font-size: 14px; }
  </style>
</head>
<body>
  <main>
    <div class="icon">${ok ? '&#10003;' : '!'}</div>
    <h1>${escapeHtml(title)}</h1>
    <p>${escapeHtml(message)}</p>
    <p style="margin-top:8px">${escapeHtml(hint)}</p>
    <a href="${escapeHtml(settingsUrl)}">Back to Settings</a>
  </main>
  <script>
    (function () {
      var payload = ${payload};
      try {
        if (window.opener && !window.opener.closed) {
          window.opener.postMessage(payload, '*');
          window.close();
          return;
        }
      } catch (e) {}
      ${ok ? `setTimeout(function () { window.location.href = ${JSON.stringify(settingsUrl)}; }, 900);` : ''}
    })();
  </script>
</body>
</html>`;
}

// ---------------------------------------------------------------------------
// Email OAuth callback (no bearer token; the signed state identifies the tenant)
// ---------------------------------------------------------------------------
router.get('/email/oauth/:provider/callback', async (req: Request, res: Response) => {
  const provider = String(req.params.provider || '');
  const cfg = getEmailOAuthConfig(provider);
  if (!cfg || (provider !== 'google' && provider !== 'microsoft')) {
    return res.status(400).type('html').send(oauthResultHtml(false, 'Unknown email sign-in provider.'));
  }

  try {
    if (req.query.error) {
      const reason = String(req.query.error_description || req.query.error || 'Sign-in was cancelled.');
      return res.status(200).type('html').send(oauthResultHtml(false, reason));
    }

    const stateToken = typeof req.query.state === 'string' ? req.query.state : '';
    if (!stateToken) throw new Error('Missing sign-in state.');
    const decoded = jwt.verify(stateToken, config.jwtSecret) as any;
    if (decoded?.typ !== 'integration_oauth' || decoded?.provider !== cfg.provider || !decoded?.tenantId) {
      throw new Error('Invalid sign-in state.');
    }

    const code = typeof req.query.code === 'string' ? req.query.code : '';
    if (!code) throw new Error('Sign-in was cancelled.');

    const redirectUri = oauthRedirectUri(publicBaseUrl(req), cfg.provider);
    const tokens = await exchangeOAuthCode(cfg, code, redirectUri);
    const tenantRes = await pool.query('SELECT name FROM tenants WHERE id = $1', [decoded.tenantId]);
    const existing = (await getTenantSettings(decoded.tenantId)) || {};

    await updateTenantSettings(decoded.tenantId, {
      email_provider: cfg.provider === 'google' ? 'gmail' : 'outlook',
      email_auth_type: cfg.provider,
      email_oauth_refresh_token: encrypt(tokens.refreshToken),
      smtp_host: cfg.smtpHost,
      smtp_port: cfg.smtpPort,
      smtp_secure: cfg.smtpSecure,
      smtp_user: tokens.email,
      smtp_password: null,
      smtp_from_name: existing.smtp_from_name || tenantNameFromRow(tenantRes.rows[0]),
      smtp_from_email: tokens.email,
      email_connected_at: new Date(),
      email_connected_email: tokens.email,
    });

    await auditLog({
      tenantId: decoded.tenantId,
      userId: decoded.userId || null,
      action: 'integration.email_connected',
      entityType: 'tenant_settings',
      entityId: decoded.tenantId,
      details: { provider: cfg.provider, email: tokens.email },
    });

    return res.status(200).type('html').send(oauthResultHtml(true, `Email connected as ${tokens.email}.`));
  } catch (err: any) {
    console.error('Email OAuth callback error:', err?.response?.data || err?.message || err);
    const message =
      err?.name === 'TokenExpiredError'
        ? 'The sign-in link expired. Close this window and try again.'
        : errorDetail(err, 'Could not connect email.');
    return res.status(200).type('html').send(oauthResultHtml(false, message));
  }
});

// Gateway self-registration. The WhatsApp gateway posts its current public
// address here whenever it starts, so a moved tunnel is picked up instantly
// with no redeploy and no manual step. Before trusting the address we call it
// back and make sure it is a Halo gateway that accepts the supplied key.
const gatewayAnnounceSchema = z.object({
  url: z.string().trim().min(8).max(500),
  key: z.string().trim().min(8).max(500),
});

router.post('/whatsapp/gateway/announce', async (req: Request, res) => {
  const parsed = parseBody(gatewayAnnounceSchema, req.body || {});
  if (!parsed.ok) return res.status(400).json({ error: parsed.error });
  const url = parsed.data.url.trim().replace(/\/$/, '');
  if (!/^https?:\/\//i.test(url)) {
    return res.status(400).json({ error: 'The gateway address must start with http:// or https://' });
  }
  try {
    const probe = await axios.get(`${url}/`, { timeout: 15000 });
    if (String(probe.data?.service || '') !== 'halo-baileys-gateway') {
      return res.status(400).json({ error: 'That address is not a Halo gateway.' });
    }
    const authed = await axios.get(`${url}/instance/fetchInstances`, {
      headers: { apikey: parsed.data.key },
      timeout: 15000,
    });
    if (!Array.isArray(authed.data)) {
      return res.status(401).json({ error: 'The gateway rejected the key.' });
    }
    const saved = await saveEvolutionTarget({ url, key: parsed.data.key });
    const connected = authed.data.filter((i: any) => String(i?.state || '') === 'open').length;
    console.log(`gateway announced: ${url} (${authed.data.length} instance(s), ${connected} connected)`);
    return res.json({ ok: true, url: saved.url, instances: authed.data.length, connected });
  } catch (err: any) {
    console.error('Gateway announce failed:', err?.response?.data || err?.message || err);
    return res.status(502).json({ error: errorDetail(err, 'Could not reach that gateway address.') });
  }
});

// Everything below requires a logged-in staff session scoped to a tenant.
router.use(authenticate);
router.use(tenantScope);
router.use(requireTenant);

// ---------------------------------------------------------------------------
// Email: one-click OAuth sign-in (Google / Microsoft)
// ---------------------------------------------------------------------------
router.post('/email/oauth/:provider/start', requireRole('admin'), async (req: AuthRequest, res) => {
  const provider = String(req.params.provider || '');
  if (provider !== 'google' && provider !== 'microsoft') {
    return res.status(400).json({ error: 'Unknown sign-in provider. Use google or microsoft.' });
  }
  const cfg = getEmailOAuthConfig(provider);
  if (!cfg || !cfg.clientId || !cfg.clientSecret) {
    return res.status(400).json({
      error: `${cfg?.label || provider} sign-in is not set up on this server yet. Use the app password option, or ask your administrator to add the OAuth keys shown in .env.example.`,
    });
  }

  try {
    const tenantId = (req as any).tenantId as string;
    const redirectUri = oauthRedirectUri(publicBaseUrl(req), cfg.provider);
    const state = jwt.sign(
      {
        typ: 'integration_oauth',
        provider: cfg.provider,
        tenantId,
        userId: req.user!.id,
      },
      config.jwtSecret,
      { expiresIn: '10m' }
    );
    return res.json({ url: buildOAuthUrl(cfg, redirectUri, state) });
  } catch (err: any) {
    return res.status(500).json({ error: errorDetail(err, 'Could not start sign-in.') });
  }
});

const emailConnectSchema = z.object({
  provider: z.enum(['gmail', 'outlook', 'zoho', 'brevo', 'resend', 'smtp']),
  email: z.string().trim().email('Enter a valid email address').max(255),
  password: z.string().min(1, 'Enter the app password or API key').max(1000),
  sender_name: z.string().trim().max(100).optional(),
  host: z.string().trim().max(255).optional(),
  port: z.union([z.coerce.number().int().min(1).max(65535), z.literal('')]).optional(),
  secure: z.boolean().optional(),
  test_to: z.union([z.string().trim().email('Enter a valid test email'), z.literal('')]).optional(),
});

function presetFieldValue(provider: any, key: string): any {
  return provider?.fields?.find((field: any) => field.key === key)?.value;
}

// Connect an SMTP / app-password mailbox. Credentials are verified before saving.
router.post('/email/connect', requireRole('admin'), async (req: AuthRequest, res) => {
  const parsed = parseBody(emailConnectSchema, req.body);
  if (!parsed.ok) return res.status(400).json({ error: parsed.error });
  const data = parsed.data;

  const tenantId = (req as any).tenantId as string;
  const provider = findProvider('email', data.provider);
  if (!provider) return res.status(400).json({ error: 'Unknown email provider.' });

  const presetHost = presetFieldValue(provider, 'smtp_host');
  const presetPort = presetFieldValue(provider, 'smtp_port');
  const presetSecure = presetFieldValue(provider, 'smtp_secure');
  const host = String(data.host || presetHost || '').trim();
  const port = typeof data.port === 'number' && Number.isFinite(data.port) ? data.port : Number(presetPort || 587);
  const secure = data.secure !== undefined ? data.secure : Boolean(presetSecure);

  if (!host) return res.status(400).json({ error: 'Enter your mail server host, for example smtp.example.com.' });
  if (!/^[a-zA-Z0-9.-]+$/.test(host)) {
    return res.status(400).json({ error: 'Enter only the mail server hostname, for example smtp.example.com (without http://).' });
  }

  try {
    const existing = (await getTenantSettings(tenantId)) || {};
    const tenantRes = await pool.query('SELECT name FROM tenants WHERE id = $1', [tenantId]);
    const smtpUser = data.provider === 'resend' ? 'resend' : data.email;
    const fromName = data.sender_name?.trim() || existing.smtp_from_name || tenantNameFromRow(tenantRes.rows[0]);

    const candidate = {
      ...existing,
      email_provider: data.provider,
      email_auth_type: 'smtp',
      smtp_host: host,
      smtp_port: port,
      smtp_secure: secure,
      smtp_user: smtpUser,
      smtp_password: data.password,
      smtp_from_name: fromName,
      smtp_from_email: data.email,
    };

    const service = new EmailService(candidate);
    await service.verify();
    if (data.test_to) {
      await service.sendEmail(data.test_to, 'Halo Halo test', '<p>This is a test message. Your email settings work.</p>');
    }

    await updateTenantSettings(tenantId, {
      email_provider: data.provider,
      email_auth_type: 'smtp',
      email_oauth_refresh_token: null,
      smtp_host: host,
      smtp_port: port,
      smtp_secure: secure,
      smtp_user: smtpUser,
      smtp_password: encrypt(data.password),
      smtp_from_name: fromName,
      smtp_from_email: data.email,
      email_connected_at: new Date(),
      email_connected_email: data.email,
    });

    await auditLog({
      tenantId,
      userId: req.user!.id,
      action: 'integration.email_connected',
      entityType: 'tenant_settings',
      entityId: tenantId,
      details: { provider: data.provider, email: data.email },
    });

    return res.json({
      ok: true,
      account: data.email,
      message: data.test_to
        ? `Connected ${data.email} and sent a test email to ${data.test_to}.`
        : `Connected ${data.email}. The mail server accepted the login.`,
    });
  } catch (err: any) {
    console.error('Email connect error:', err?.response?.data || err?.message || err);
    return res.status(502).json({
      error: `Could not connect this mailbox: ${errorDetail(err, 'the mail server refused the login. Check the email address and app password.')}`,
    });
  }
});

router.post('/email/disconnect', requireRole('admin'), async (req: AuthRequest, res) => {
  try {
    const tenantId = (req as any).tenantId as string;
    const existing = await getTenantSettings(tenantId);
    if (existing?.email_auth_type === 'google' && existing.email_oauth_refresh_token) {
      axios
        .post('https://oauth2.googleapis.com/revoke', new URLSearchParams({ token: String(existing.email_oauth_refresh_token) }).toString(), {
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          timeout: 10000,
        })
        .catch(() => {});
    }

    await updateTenantSettings(tenantId, {
      email_auth_type: 'smtp',
      email_oauth_refresh_token: null,
      smtp_user: null,
      smtp_password: null,
      smtp_from_email: null,
      email_connected_at: null,
      email_connected_email: null,
    });

    await auditLog({
      tenantId,
      userId: req.user!.id,
      action: 'integration.email_disconnected',
      entityType: 'tenant_settings',
      entityId: tenantId,
    });
    return res.json({ ok: true });
  } catch (err: any) {
    return res.status(500).json({ error: errorDetail(err, 'Could not disconnect email.') });
  }
});

// ---------------------------------------------------------------------------
// WhatsApp: Meta Embedded Signup (OAuth) — "Authorize WhatsApp" path.
// The browser completes Meta's Facebook Login for Business flow and sends the
// short-lived code here; we exchange it server-to-server for a business
// token, subscribe this app to the customer's WABA with a per-tenant webhook
// override, register the number, and store everything encrypted.
// ---------------------------------------------------------------------------
const metaOauthExchangeSchema = z.object({
  code: z.string().trim().min(10).max(4000),
  wabaId: z.string().trim().max(50).optional(),
  phoneNumberId: z.string().trim().max(50).optional(),
  businessId: z.string().trim().max(50).optional(),
});

const metaOauthConfigSchema = z.object({
  appId: z.string().trim().max(60).optional(),
  appSecret: z.string().trim().max(500).optional(),
  configId: z.string().trim().max(60).optional(),
});

// Super admin only: save the platform's Meta app credentials (from the
// super admin's own Meta app) so every workspace can use one-click sign-in.
// The secret is stored encrypted and never sent back to the browser.
router.post('/whatsapp/meta/oauth/config', requireRole('super_admin'), async (req: AuthRequest, res) => {
  const parsed = parseBody(metaOauthConfigSchema, req.body);
  if (!parsed.ok) return res.status(400).json({ error: parsed.error });
  try {
    const saved = await saveMetaOAuthConfig({
      appId: parsed.data.appId,
      appSecret: parsed.data.appSecret,
      configId: parsed.data.configId,
    });
    await auditLog({
      tenantId: (req as any).tenantId,
      userId: req.user!.id,
      action: 'settings.meta_oauth_config_updated',
      entityType: 'platform_config',
      entityId: 'meta_oauth',
      details: {
        app_id_saved: Boolean(saved.appId),
        app_secret_saved: saved.secretSaved,
        config_id_saved: Boolean(saved.configId),
      },
    });
    res.json({
      ok: true,
      metaOAuth: Boolean(saved.appId && saved.appSecret && saved.configId),
      metaAppId: saved.appId,
      metaEmbeddedConfigId: saved.configId,
      metaSecretSaved: saved.secretSaved,
    });
  } catch (err: any) {
    res.status(500).json({ error: err.message || 'Could not save the Meta app values.' });
  }
});

// Platform gateway (Baileys) address — super admin only. Tunnels move, so this
// can be repointed instantly without a redeploy.
const evolutionTargetSchema = z.object({
  url: z.string().trim().max(500).optional(),
  key: z.string().trim().max(500).optional(),
});

router.get('/whatsapp/evolution/platform', requireRole('super_admin'), async (_req: AuthRequest, res) => {
  const target = await getEvolutionTarget();
  let reachable = false;
  let state: string | null = null;
  if (target.url && target.key) {
    try {
      const r = await axios.get(`${target.url}/instance/fetchInstances`, {
        headers: { apikey: target.key },
        timeout: 12000,
      });
      reachable = true;
      state = Array.isArray(r.data) ? `${r.data.length} instance(s)` : 'ok';
    } catch (err: any) {
      state = errorDetail(err, 'unreachable');
    }
  }
  res.json({
    url: target.url,
    keySaved: Boolean(target.key),
    source: target.source,
    reachable,
    state,
  });
});

router.post('/whatsapp/evolution/platform', requireRole('super_admin'), async (req: AuthRequest, res) => {
  const parsed = parseBody(evolutionTargetSchema, req.body || {});
  if (!parsed.ok) return res.status(400).json({ error: parsed.error });
  const url = String(parsed.data.url || '').trim();
  if (url && !/^https?:\/\//i.test(url)) {
    return res.status(400).json({ error: 'The gateway address must start with http:// or https://' });
  }
  try {
    const saved = await saveEvolutionTarget({ url, key: parsed.data.key });
    await auditLog({
      tenantId: (req as any).tenantId,
      userId: req.user!.id,
      action: 'settings.evolution_target_updated',
      entityType: 'platform_config',
      entityId: 'evolution',
      details: { url_set: Boolean(saved.url), key_saved: Boolean(saved.key) },
    });
    res.json({ ok: true, url: saved.url, keySaved: Boolean(saved.key), source: saved.source });
  } catch (err: any) {
    res.status(500).json({ error: err.message || 'Could not save the gateway address.' });
  }
});

router.post('/whatsapp/meta/oauth/exchange', requireRole('admin'), async (req: AuthRequest, res) => {  const parsed = parseBody(metaOauthExchangeSchema, req.body);
  if (!parsed.ok) return res.status(400).json({ error: parsed.error });
  const data = parsed.data;
  const tenantId = (req as any).tenantId as string;

  const { appId, appSecret } = await getMetaOAuthConfig();
  if (!appId || !appSecret) {
    return res.status(400).json({
      error:
        'One-click Meta sign-in is not set up yet. The platform owner (super admin) can add the Meta app values in Settings > WhatsApp > Connect with Meta (OAuth) — or use Manual setup below.',
    });
  }

  const graph = `https://graph.facebook.com/${META_GRAPH_VERSION}`;

  try {
    const existing = (await getTenantSettings(tenantId)) || {};

    // 1) Exchange the short-lived code for a business token (do this fast —
    //    codes expire in minutes).
    const exchRes = await axios.get(`${graph}/oauth/access_token`, {
      params: { client_id: appId, client_secret: appSecret, code: data.code },
      timeout: 15000,
    });
    let token = String(exchRes.data?.access_token || '');
    if (!token) throw new Error('Meta did not return an access token.');

    // 2) Best-effort upgrade to a long-lived token.
    try {
      const longRes = await axios.get(`${graph}/oauth/access_token`, {
        params: { grant_type: 'fb_exchange_token', client_id: appId, client_secret: appSecret, fb_exchange_token: token },
        timeout: 15000,
      });
      if (longRes.data?.access_token) token = String(longRes.data.access_token);
    } catch (err) {
      console.warn('Meta long-lived token exchange skipped:', providerErrorMessage(err));
    }

    const authHeaders = { Authorization: `Bearer ${token}` };

    // 3) Validate the token belongs to our app and discover the WABA if needed.
    let wabaId = String(data.wabaId || '').trim();
    try {
      const dbg = await axios.get(`${graph}/debug_token`, {
        params: { input_token: token, access_token: `${appId}|${appSecret}` },
        timeout: 15000,
      });
      const appOk = dbg.data?.data?.app_id === appId;
      if (!appOk) {
        return res.status(403).json({ error: 'Meta returned a token for a different app. Please try connecting again.' });
      }
      if (!wabaId) wabaId = extractWabaFromDebugToken(dbg.data?.data) || '';
    } catch (err) {
      console.warn('Meta debug_token check skipped:', providerErrorMessage(err));
    }

    // 4) Resolve the phone number id (from the flow, or via the WABA).
    let phoneNumberId = String(data.phoneNumberId || '').trim();
    if (!phoneNumberId && wabaId) {
      try {
        const phones = await axios.get(`${graph}/${encodeURIComponent(wabaId)}/phone_numbers`, {
          params: { fields: 'id,display_phone_number,verified_name' },
          headers: authHeaders,
          timeout: 15000,
        });
        phoneNumberId = pickPhoneNumberId(phones.data) || '';
      } catch {}
    }
    if (!phoneNumberId) {
      return res.status(400).json({
        error: 'Meta connected your business account but returned no phone number. Add a number in WhatsApp Manager, then try again — or use Manual setup.',
      });
    }

    // 5) Phone display info (best effort).
    let displayNumber = '';
    let verifiedName = '';
    try {
      const infoRes = await axios.get(`${graph}/${encodeURIComponent(phoneNumberId)}`, {
        params: { fields: 'display_phone_number,verified_name' },
        headers: authHeaders,
        timeout: 15000,
      });
      displayNumber = String(infoRes.data?.display_phone_number || '').trim().slice(0, 30);
      verifiedName = String(infoRes.data?.verified_name || '').trim().slice(0, 255);
    } catch {}

    let accountName = verifiedName || displayNumber || 'WhatsApp';
    if (data.businessId && !verifiedName) {
      try {
        const biz = await axios.get(`${graph}/${encodeURIComponent(String(data.businessId))}`, {
          params: { fields: 'name' },
          headers: authHeaders,
          timeout: 15000,
        });
        if (biz.data?.name) accountName = String(biz.data.name).slice(0, 255);
      } catch {}
    }

    const verifyToken = existing.whatsapp_verify_token || randomToken(16);
    const webhookUrl = `${publicBaseUrl(req)}/api/webhooks/whatsapp/${tenantId}`;

    // 6) Subscribe our app to this customer's WABA with a per-tenant webhook override.
    let warning = '';
    if (wabaId) {
      try {
        await axios.post(`${graph}/${encodeURIComponent(wabaId)}/subscribed_apps`, null, {
          params: { override_callback_uri: webhookUrl, verify_token: verifyToken },
          headers: authHeaders,
          timeout: 15000,
        });
      } catch (err) {
        console.error('Meta webhook subscription failed:', providerErrorMessage(err));
        warning =
          'Connected, but automatic webhook subscription failed. In Meta WhatsApp > Configuration, set the Callback URL and Verify Token shown below, then subscribe to the messages field.';
      }
    }

    // 7) Register the number for Cloud API use (best effort; already-registered is fine).
    let registerPin = String(existing.whatsapp_register_pin || '').trim();
    if (!registerPin) registerPin = String(Math.floor(100000 + Math.random() * 900000));
    try {
      await axios.post(
        `${graph}/${encodeURIComponent(phoneNumberId)}/register`,
        { messaging_product: 'whatsapp', pin: registerPin },
        { headers: { ...authHeaders, 'Content-Type': 'application/json' }, timeout: 15000 }
      );
    } catch (err) {
      console.warn('WhatsApp number registration skipped (may already be registered):', providerErrorMessage(err));
    }

    const fields: Record<string, any> = {
      whatsapp_provider: 'meta_cloud',
      whatsapp_phone_number_id: phoneNumberId,
      whatsapp_access_token: encrypt(token),
      whatsapp_verify_token: verifyToken,
      whatsapp_webhook_secret: encrypt(appSecret),
      whatsapp_phone_number: displayNumber || existing.whatsapp_phone_number || null,
      whatsapp_connected_at: new Date(),
      whatsapp_connected_account: accountName.slice(0, 255),
    };
    if (wabaId) fields.whatsapp_waba_id = wabaId;
    if (registerPin) fields.whatsapp_register_pin = encrypt(registerPin);
    await updateTenantSettings(tenantId, fields);

    await auditLog({
      tenantId,
      userId: req.user!.id,
      action: 'integration.whatsapp_connected',
      entityType: 'tenant_settings',
      entityId: tenantId,
      details: { provider: 'meta_oauth', phone_number_id: phoneNumberId, waba_id: wabaId || null },
    });

    return res.json({
      ok: true,
      account: { phone_number_id: phoneNumberId, display_phone_number: displayNumber, verified_name: accountName },
      webhook_url: webhookUrl,
      verify_token: verifyToken,
      warning: warning || null,
      message: `Connected ${accountName} via Meta.`,
    });
  } catch (err: any) {
    console.error('Meta OAuth exchange error:', err?.response?.data || err?.message || err);
    if (err?.response) {
      return res.status(502).json({
        error: `Meta sign-in exchange failed: ${providerErrorMessage(err)} The code may have expired — please try connecting again.`,
      });
    }
    return res.status(500).json({ error: errorDetail(err, 'Could not complete Meta sign-in.') });
  }
});

// ---------------------------------------------------------------------------
// WhatsApp: Meta Cloud API guided connect (manual)
// ---------------------------------------------------------------------------
const metaConnectSchema = z.object({
  phone_number_id: z.string().trim().min(5, 'Enter the Phone Number ID from Meta').max(100),
  access_token: z.string().trim().min(10, 'Enter the WhatsApp access token').max(4000),
  app_secret: z.string().trim().max(500).optional(),
  waba_id: z.string().trim().max(50).optional(),
});

router.post('/whatsapp/meta/connect', requireRole('admin'), async (req: AuthRequest, res) => {
  const parsed = parseBody(metaConnectSchema, req.body);
  if (!parsed.ok) return res.status(400).json({ error: parsed.error });
  const data = parsed.data;
  const tenantId = (req as any).tenantId as string;

  try {
    const existing = (await getTenantSettings(tenantId)) || {};
    const appSecret = data.app_secret || '';
    const hasSavedSecret = Boolean(appSecret || existing.whatsapp_webhook_secret || process.env.META_APP_SECRET);
    if (!hasSavedSecret && config.isProduction) {
      return res.status(400).json({
        error: 'App Secret is required so incoming WhatsApp messages can be verified. Copy it from Meta > App settings > Basic.',
      });
    }

    const infoUrl = `https://graph.facebook.com/${META_GRAPH_VERSION}/${encodeURIComponent(data.phone_number_id)}?fields=display_phone_number,verified_name`;
    let info: any;
    try {
      const infoRes = await axios.get(infoUrl, {
        headers: { Authorization: `Bearer ${data.access_token}` },
        timeout: 15000,
      });
      info = infoRes.data || {};
    } catch (err: any) {
      return res.status(502).json({
        error: `Meta did not accept these credentials: ${providerErrorMessage(err)}`,
      });
    }

    const displayNumber = String(info.display_phone_number || '').trim().slice(0, 30);
    const verifiedName = String(info.verified_name || '').trim().slice(0, 255);
    const verifyToken = existing.whatsapp_verify_token || randomToken(16);

    const fields: Record<string, any> = {
      whatsapp_provider: 'meta_cloud',
      whatsapp_phone_number_id: data.phone_number_id,
      whatsapp_access_token: encrypt(data.access_token),
      whatsapp_verify_token: verifyToken,
      whatsapp_phone_number: displayNumber || existing.whatsapp_phone_number || null,
      whatsapp_connected_at: new Date(),
      whatsapp_connected_account: (verifiedName || displayNumber || 'WhatsApp').slice(0, 255),
    };
    if (appSecret) fields.whatsapp_webhook_secret = encrypt(appSecret);
    if (data.waba_id) fields.whatsapp_waba_id = data.waba_id;
    await updateTenantSettings(tenantId, fields);

    await auditLog({
      tenantId,
      userId: req.user!.id,
      action: 'integration.whatsapp_connected',
      entityType: 'tenant_settings',
      entityId: tenantId,
      details: { provider: 'meta_cloud', phone_number_id: data.phone_number_id },
    });

    return res.json({
      ok: true,
      account: {
        phone_number_id: data.phone_number_id,
        display_phone_number: displayNumber,
        verified_name: verifiedName,
      },
      webhook_url: `${publicBaseUrl(req)}/api/webhooks/whatsapp/${tenantId}`,
      verify_token: verifyToken,
      app_secret_saved: Boolean(appSecret || existing.whatsapp_webhook_secret || process.env.META_APP_SECRET),
      message: `Connected ${verifiedName || displayNumber || 'WhatsApp'}.`,
    });
  } catch (err: any) {
    console.error('Meta connect error:', err?.response?.data || err?.message || err);
    return res.status(500).json({ error: errorDetail(err, 'Could not connect Meta WhatsApp.') });
  }
});

router.post('/whatsapp/meta/disconnect', requireRole('admin'), async (req: AuthRequest, res) => {
  try {
    const tenantId = (req as any).tenantId as string;
    await updateTenantSettings(tenantId, {
      whatsapp_access_token: null,
      whatsapp_connected_at: null,
      whatsapp_connected_account: null,
    });
    await auditLog({
      tenantId,
      userId: req.user!.id,
      action: 'integration.whatsapp_disconnected',
      entityType: 'tenant_settings',
      entityId: tenantId,
      details: { provider: 'meta_cloud' },
    });
    return res.json({ ok: true });
  } catch (err: any) {
    return res.status(500).json({ error: errorDetail(err, 'Could not disconnect WhatsApp.') });
  }
});

// ---------------------------------------------------------------------------
// WhatsApp: Evolution API one-click QR connect
// ---------------------------------------------------------------------------
const evolutionCheckSchema = z.object({
  api_url: z.string().trim().max(2048).optional(),
  api_key: z.string().trim().max(4000).optional(),
});

// Pre-flight check for layman setup: is the Evolution server reachable and
// does the secret key work? Returns plain-language guidance, never throws
// provider payloads at the user.
router.post('/whatsapp/evolution/check', requireRole('admin'), async (req: AuthRequest, res) => {
  const parsed = parseBody(evolutionCheckSchema, req.body || {});
  if (!parsed.ok) return res.status(400).json({ error: parsed.error });
  try {
    const tenantId = (req as any).tenantId as string;
    const existing = (await getTenantSettings(tenantId)) || {};
    // Explicit request values win, then the platform-managed gateway (database
    // value first, env fallback - the tunnel URL changes over time), then any
    // tenant-saved server (which may point at an old tunnel that no longer exists).
    const target = await getEvolutionTarget();
    const apiUrl = String(parsed.data.api_url || target.url || existing.whatsapp_api_url || '')
      .trim()
      .replace(/\/+$/, '');
    const apiKey = String(parsed.data.api_key || target.key || existing.whatsapp_api_key || '').trim();

    if (!apiUrl || !apiKey) {
      return res.status(400).json({
        ok: false,
        state: 'missing',
        error: 'Enter the server address and secret key first, then tap Check.',
      });
    }
    try {
      const parsedUrl = new URL(apiUrl);
      if (parsedUrl.protocol !== 'http:' && parsedUrl.protocol !== 'https:') throw new Error('bad protocol');
    } catch {
      return res.status(400).json({
        ok: false,
        state: 'invalid',
        error: 'That server address does not look right. It should start with https:// like https://evolution.example.com',
      });
    }

    const service = new WhatsAppService({
      ...existing,
      whatsapp_provider: 'evolution',
      whatsapp_api_url: apiUrl,
      whatsapp_api_key: apiKey,
      whatsapp_connection_type: 'baileys',
    });

    try {
      await service.listInstances();
      return res.json({
        ok: true,
        state: 'ok',
        message: 'Server is reachable and the secret key works. You can show the QR code next.',
      });
    } catch (err: any) {
      const kind = classifyEvolutionCheckError(err);
      if (kind === 'unauthorized') {
        return res.json({
          ok: false,
          state: 'unauthorized',
          message: 'The secret key was refused. Copy the exact AUTHENTICATION_API_KEY from your Evolution server settings and paste it again.',
        });
      }
      if (kind === 'unreachable') {
        return res.json({
          ok: false,
          state: 'unreachable',
          message: 'Could not reach that server address. Check the address is correct, starts with https://, and that Evolution is running.',
        });
      }
      return res.json({
        ok: false,
        state: 'unknown',
        message: `The server answered something unexpected: ${providerErrorMessage(err).slice(0, 200)}`,
      });
    }
  } catch (err: any) {
    return res.status(500).json({ error: errorDetail(err, 'Could not check the server.') });
  }
});

const evolutionConnectSchema = z.object({
  api_url: z.string().trim().max(2048).optional(),
  api_key: z.string().trim().max(4000).optional(),
  instance_name: z.string().trim().regex(/^[A-Za-z0-9_-]{3,60}$/, 'Use 3-60 letters, numbers, hyphens or underscores').optional().or(z.literal('')),
});

router.post('/whatsapp/evolution/connect', requireRole('admin'), async (req: AuthRequest, res) => {
  const parsed = parseBody(evolutionConnectSchema, req.body || {});
  if (!parsed.ok) return res.status(400).json({ error: parsed.error });
  const data = parsed.data;
  const tenantId = (req as any).tenantId as string;

  try {
    const existing = (await getTenantSettings(tenantId)) || {};
    // Explicit request values win, then the platform-managed gateway (database
    // value first, env fallback - the tunnel URL changes over time), then any
    // tenant-saved server (which may point at an old tunnel that no longer exists).
    const target = await getEvolutionTarget();
    const apiUrl = String(data.api_url || target.url || existing.whatsapp_api_url || '').trim().replace(/\/+$/, '');
    const apiKey = String(data.api_key || target.key || existing.whatsapp_api_key || '').trim();

    if (!apiUrl || !apiKey) {
      return res.status(400).json({
        error: 'Enter the Evolution API server URL and API key to create a QR code. The server administrator can also set EVOLUTION_API_URL and EVOLUTION_API_KEY to make this one-click.',
      });
    }
    try {
      const parsedUrl = new URL(apiUrl);
      if (parsedUrl.protocol !== 'http:' && parsedUrl.protocol !== 'https:') throw new Error('bad protocol');
    } catch {
      return res.status(400).json({ error: 'Evolution API URL must start with http:// or https://.' });
    }

    const serverChanged =
      Boolean(existing.whatsapp_api_url) && String(existing.whatsapp_api_url).replace(/\/+$/, '') !== apiUrl;
    const instanceName =
      data.instance_name ||
      (!serverChanged && existing.whatsapp_instance_name) ||
      `lp-${tenantId.replace(/-/g, '').slice(0, 12)}`;
    const webhookSecret = existing.whatsapp_webhook_secret || randomToken(24);
    const verifyToken = existing.whatsapp_verify_token || randomToken(16);
    const webhookUrl = `${publicBaseUrl(req)}/api/webhooks/whatsapp/${tenantId}?token=${encodeURIComponent(webhookSecret)}`;

    const candidate = {
      ...existing,
      whatsapp_provider: 'evolution',
      whatsapp_api_url: apiUrl,
      whatsapp_api_key: apiKey,
      whatsapp_instance_name: instanceName,
      whatsapp_connection_type: 'baileys',
      whatsapp_webhook_secret: webhookSecret,
    };
    const service = new WhatsAppService(candidate);

    let created = false;
    let warning = '';
    let found: any = null;
    try {
      found = await service.findInstance(instanceName);
    } catch (findErr: any) {
      const status = findErr?.response?.status;
      if (status === 401 || status === 403) throw findErr;
      // Older servers may not expose fetchInstances; try creating the instance.
    }

    if (!found) {
      try {
        await service.createInstance(instanceName, webhookUrl);
        created = true;
      } catch (createErr: any) {
        const msg = String(providerErrorMessage(createErr)).toLowerCase();
        const status = createErr?.response?.status;
        if (!(status === 409 || msg.includes('already') || msg.includes('exists') || msg.includes('in use'))) {
          throw createErr;
        }
      }
    }

    try {
      await service.setWebhook(webhookUrl);
    } catch (webhookErr: any) {
      warning = `Connected to Evolution, but the webhook could not be set automatically: ${providerErrorMessage(webhookErr)}`;
      console.error('Evolution setWebhook error:', webhookErr?.response?.data || webhookErr?.message || webhookErr);
    }

    const status = await service.getStatus();
    const connected = status.state === 'open';
    let qr: ReturnType<typeof normalizeQrResponse> | null = null;
    if (!connected) {
      const qrRaw = await service.connectInstance();
      qr = normalizeQrResponse(qrRaw);
      if (!qr.base64 && !qr.code && !qr.pairingCode) {
        throw new Error('Evolution did not return a QR code. Check the Evolution API URL and try again.');
      }
    }

    const detectedPhone = ownerPhoneNumber(status.phone_number || status.owner || '');
    const fields: Record<string, any> = {
      whatsapp_provider: 'evolution',
      whatsapp_api_url: apiUrl,
      whatsapp_api_key: encrypt(apiKey),
      whatsapp_instance_name: instanceName,
      whatsapp_connection_type: 'baileys',
      whatsapp_webhook_secret: encrypt(webhookSecret),
      whatsapp_verify_token: verifyToken,
      whatsapp_connected_at: connected ? new Date() : null,
      whatsapp_connected_account: connected
        ? String(status.profileName || detectedPhone || existing.whatsapp_phone_number || 'WhatsApp').slice(0, 255)
        : null,
    };
    if (detectedPhone.length >= 6) fields.whatsapp_phone_number = detectedPhone;
    await updateTenantSettings(tenantId, fields);

    await auditLog({
      tenantId,
      userId: req.user!.id,
      action: 'integration.whatsapp_qr_started',
      entityType: 'tenant_settings',
      entityId: tenantId,
      details: { provider: 'evolution', instance: instanceName, created, connected },
    });

    return res.json({
      ok: true,
      provider: 'evolution',
      instance_name: instanceName,
      created,
      connected,
      qr,
      state: connected ? 'open' : 'waiting_for_scan',
      warning: warning || null,
    });
  } catch (err: any) {
    console.error('Evolution connect error:', err?.response?.data || err?.message || err);
    return res.status(502).json({
      error: `Could not connect to Evolution API: ${errorDetail(err, 'the server refused the request.')}`,
    });
  }
});

router.get('/whatsapp/evolution/status', requireRole('admin'), async (req: AuthRequest, res) => {
  try {
    const tenantId = (req as any).tenantId as string;
    const settings = (await getTenantSettings(tenantId)) || {};
    const target = await getEvolutionTarget();
    const configured =
      Boolean(target.url && target.key) || Boolean(settings.whatsapp_api_url && settings.whatsapp_api_key);
    if (
      (settings.whatsapp_provider || 'evolution') !== 'evolution' ||
      !settings.whatsapp_instance_name ||
      !configured
    ) {
      return res.json({ connected: false, state: 'not_configured' });
    }

    const service = new WhatsAppService(settings);
    const status = await service.getStatus();
    if (status.state === 'open') {
      const detectedPhone = ownerPhoneNumber(status.phone_number || status.owner || '');
      const account = String(
        status.profileName || status.phone_number || detectedPhone || settings.whatsapp_phone_number || settings.whatsapp_connected_account || 'WhatsApp'
      ).slice(0, 255);
      const fields: Record<string, any> = {
        whatsapp_connected_at: settings.whatsapp_connected_at || new Date(),
        whatsapp_connected_account: account,
      };
      if (detectedPhone.length >= 6 && !settings.whatsapp_phone_number) {
        fields.whatsapp_phone_number = detectedPhone;
      }
      await updateTenantSettings(tenantId, fields);
      return res.json({
        connected: true,
        state: 'open',
        account,
        phone_number: fields.whatsapp_phone_number || settings.whatsapp_phone_number || detectedPhone || null,
      });
    }
    return res.json({
      connected: false,
      state: status.state || 'close',
      error: status.error || null,
    });
  } catch (err: any) {
    return res.json({ connected: false, state: 'error', error: errorDetail(err, 'Could not check WhatsApp status.') });
  }
});

router.post('/whatsapp/evolution/qr', requireRole('admin'), async (req: AuthRequest, res) => {
  try {
    const tenantId = (req as any).tenantId as string;
    const settings = (await getTenantSettings(tenantId)) || {};
    const target = await getEvolutionTarget();
    const configured =
      Boolean(target.url && target.key) || Boolean(settings.whatsapp_api_url && settings.whatsapp_api_key);
    if ((settings.whatsapp_provider || 'evolution') !== 'evolution' || !settings.whatsapp_instance_name || !configured) {
      return res.status(400).json({ error: 'Start the WhatsApp QR connection first.' });
    }
    const service = new WhatsAppService(settings);
    const qrRaw = await service.connectInstance();
    const qr = normalizeQrResponse(qrRaw);
    if (qrRaw?.result === 'connected') {
      return res.json({ ok: true, connected: true, qr: null });
    }
    if (!qr.base64 && !qr.code && !qr.pairingCode) {
      return res.status(502).json({ error: 'Evolution did not return a QR code. Try connecting again.' });
    }
    return res.json({ ok: true, connected: false, qr, qrVersion: qrRaw?.qrVersion ?? null });
  } catch (err: any) {
    console.error('Evolution QR error:', err?.response?.data || err?.message || err);
    return res.status(502).json({ error: `Could not get a QR code: ${errorDetail(err, 'Evolution refused the request.')}` });
  }
});

// Link with an 8-digit pairing code instead of scanning a QR image. This is
// the most reliable path through networks that block WhatsApp Web sockets.
const pairingSchema = z.object({ phone: z.string().trim().min(8).max(25) });

router.post('/whatsapp/evolution/pairing-code', requireRole('admin'), async (req: AuthRequest, res) => {
  const parsed = parseBody(pairingSchema, req.body || {});
  if (!parsed.ok) return res.status(400).json({ error: parsed.error });
  const number = parsed.data.phone.replace(/\D/g, '');
  if (number.length < 8) {
    return res.status(400).json({ error: 'Enter the WhatsApp number with country code, digits only.' });
  }
  try {
    const tenantId = (req as any).tenantId as string;
    const settings = (await getTenantSettings(tenantId)) || {};
    const target = await getEvolutionTarget();
    const configured =
      Boolean(target.url && target.key) || Boolean(settings.whatsapp_api_url && settings.whatsapp_api_key);
    if ((settings.whatsapp_provider || 'evolution') !== 'evolution' || !settings.whatsapp_instance_name || !configured) {
      return res.status(400).json({ error: 'Start the WhatsApp QR connection first, then request a pairing code.' });
    }
    const code = await new WhatsAppService(settings).requestPairingCode(number);
    if (!code) {
      return res.status(502).json({ error: 'The WhatsApp server did not return a pairing code. Try a new QR code instead.' });
    }
    await auditLog({
      tenantId,
      userId: req.user!.id,
      action: 'integration.whatsapp_pairing_code',
      entityType: 'tenant_settings',
      entityId: tenantId,
      details: { provider: 'evolution', number_tail: number.slice(-4) },
    });
    return res.json({ ok: true, pairingCode: code });
  } catch (err: any) {
    console.error('Evolution pairing code error:', err?.response?.data || err?.message || err);
    return res.status(502).json({
      error: `Could not create a pairing code: ${errorDetail(err, 'the server refused the request.')}`,
    });
  }
});

router.post('/whatsapp/evolution/disconnect', requireRole('admin'), async (req: AuthRequest, res) => {
  try {
    const tenantId = (req as any).tenantId as string;
    const settings = await getTenantSettings(tenantId);
    let warning: string | null = null;
    if (
      settings &&
      (settings.whatsapp_provider || 'evolution') === 'evolution' &&
      settings.whatsapp_api_url &&
      settings.whatsapp_api_key &&
      settings.whatsapp_instance_name
    ) {
      try {
        await new WhatsAppService(settings).logoutInstance();
      } catch (err: any) {
        warning = `WhatsApp was disconnected here, but Evolution reported: ${providerErrorMessage(err)}`;
      }
    }

    await updateTenantSettings(tenantId, {
      whatsapp_connected_at: null,
      whatsapp_connected_account: null,
      whatsapp_phone_number: null,
    });
    await auditLog({
      tenantId,
      userId: req.user!.id,
      action: 'integration.whatsapp_disconnected',
      entityType: 'tenant_settings',
      entityId: tenantId,
      details: { provider: 'evolution' },
    });
    return res.json({ ok: true, warning });
  } catch (err: any) {
    return res.status(500).json({ error: errorDetail(err, 'Could not disconnect WhatsApp.') });
  }
});

export default router;
