import crypto from 'crypto';
import axios from 'axios';
import pool from '../../db/connection';
import { encrypt, decrypt } from '../../utils/crypto';

// Stage 6: in-house integration connector layer (no external aggregator).
// Every connector owns its own field schema, a real verification call, and
// never returns stored credentials to the browser. Status is only "connected"
// after a live test succeeds; until then a saved connection is "configured".

export type ConnectorFieldType = 'text' | 'url' | 'password' | 'email';

export interface ConnectorField {
  key: string;
  label: string;
  type: ConnectorFieldType;
  required: boolean;
  secret?: boolean;
  placeholder?: string;
  help?: string;
}

export interface ConnectorTestResult {
  ok: boolean;
  detail: string;
  meta?: Record<string, any>;
}

export interface ConnectorProvider {
  id: string;
  name: string;
  category: 'messaging' | 'automation' | 'crm' | 'productivity' | 'commerce' | 'payments';
  description: string;
  website: string;
  fields: ConnectorField[];
  testLabel: string;
  test: (config: Record<string, any>, secrets: Record<string, any>) => Promise<ConnectorTestResult>;
}

const TIMEOUT = 9000;

function isPublicHttpsUrl(raw: string): boolean {
  try {
    const url = new URL(String(raw || ''));
    if (url.protocol !== 'https:') return false;
    if (url.username || url.password) return false;
    const host = url.hostname.toLowerCase();
    if (host === 'localhost' || host.endsWith('.local') || host.endsWith('.internal')) return false;
    if (/^(127\.|10\.|192\.168\.|169\.254\.|0\.|172\.(1[6-9]|2\d|3[01])\.)/.test(host)) return false;
    if (host === '[::1]' || host === '::1') return false;
    return true;
  } catch {
    return false;
  }
}

function requireField(value: any, label: string): string {
  const v = String(value ?? '').trim();
  if (!v) throw new Error(`${label} is required.`);
  return v;
}

function errorDetail(err: any): string {
  const status = err?.response?.status;
  const data = err?.response?.data;
  const apiMessage =
    (typeof data === 'string' ? data : data?.message || data?.error_description || data?.error || data?.description) || '';
  const base = status ? `Provider responded HTTP ${status}` : err?.code === 'ECONNABORTED' ? 'Request timed out' : 'Could not reach provider';
  const msg = String(apiMessage || err?.message || '').slice(0, 220);
  return msg && !msg.includes('password') && !msg.includes('token=') ? `${base}: ${msg}` : base;
}

// ---------- Providers ----------

const slack: ConnectorProvider = {
  id: 'slack',
  name: 'Slack',
  category: 'messaging',
  description: 'Send lead alerts and workflow notifications to a Slack channel using an incoming webhook.',
  website: 'https://slack.com',
  testLabel: 'Send test message',
  fields: [
    {
      key: 'webhook_url',
      label: 'Incoming webhook URL',
      type: 'url',
      required: true,
      secret: true,
      placeholder: 'https://hooks.slack.com/services/...',
      help: 'Create an Incoming Webhook in your Slack app settings and paste its URL.',
    },
    { key: 'default_channel', label: 'Default channel note (optional)', type: 'text', required: false, placeholder: '#sales-leads' },
  ],
  async test(config) {
    const url = requireField(config.webhook_url, 'Slack webhook URL');
    if (!isPublicHttpsUrl(url) || !/hooks\.slack\.com$/i.test(new URL(url).hostname)) {
      throw new Error('Enter a Slack incoming webhook URL from hooks.slack.com.');
    }
    const res = await axios.post(url, { text: 'Halo Halo connected: this channel will receive lead alerts.' }, { timeout: TIMEOUT });
    if (res.status >= 200 && res.status < 300) return { ok: true, detail: 'Test message delivered to Slack.' };
    throw new Error(`Slack responded HTTP ${res.status}`);
  },
};

const webhook: ConnectorProvider = {
  id: 'webhook',
  name: 'Webhook / Zapier / Make',
  category: 'automation',
  description: 'POST structured lead events to any HTTPS endpoint, including Zapier or Make catch hooks.',
  website: 'https://zapier.com',
  testLabel: 'Send test event',
  fields: [
    { key: 'url', label: 'HTTPS endpoint', type: 'url', required: true, secret: true, placeholder: 'https://hooks.zapier.com/...' },
    {
      key: 'signing_secret',
      label: 'Signing secret (optional)',
      type: 'password',
      required: false,
      secret: true,
      help: 'When set, each request includes X-Halo-Signature: sha256=<hmac of the raw body>.',
    },
  ],
  async test(config) {
    const url = requireField(config.url, 'Webhook URL');
    if (!isPublicHttpsUrl(url)) throw new Error('Webhook URL must be a public HTTPS URL.');
    const body = JSON.stringify({ event: 'connection.test', source: 'halo-halo', sent_at: new Date().toISOString() });
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (config.signing_secret) {
      headers['X-Halo-Signature'] = `sha256=${crypto.createHmac('sha256', String(config.signing_secret)).update(body).digest('hex')}`;
    }
    const res = await axios.post(url, body, { headers, timeout: TIMEOUT, maxRedirects: 0 });
    if (res.status >= 200 && res.status < 300) return { ok: true, detail: `Endpoint accepted the test event (HTTP ${res.status}).` };
    throw new Error(`Endpoint responded HTTP ${res.status}`);
  },
};

const telegram: ConnectorProvider = {
  id: 'telegram',
  name: 'Telegram',
  category: 'messaging',
  description: 'Connect a Telegram bot for team alerts and lead notifications.',
  website: 'https://telegram.org',
  testLabel: 'Verify bot token',
  fields: [
    { key: 'bot_token', label: 'Bot token', type: 'password', required: true, secret: true, placeholder: '123456:ABC...', help: 'Create a bot with @BotFather.' },
    { key: 'chat_id', label: 'Default chat ID (optional)', type: 'text', required: false, placeholder: '-1001234567890' },
  ],
  async test(config) {
    const token = requireField(config.bot_token, 'Bot token');
    const res = await axios.get(`https://api.telegram.org/bot${encodeURIComponent(token)}/getMe`, { timeout: TIMEOUT });
    if (res.data?.ok) return { ok: true, detail: `Verified bot @${res.data.result?.username || 'telegram'}`, meta: { username: res.data.result?.username } };
    throw new Error('Telegram rejected the bot token');
  },
};

const notion: ConnectorProvider = {
  id: 'notion',
  name: 'Notion',
  category: 'productivity',
  description: 'Connect a Notion integration to reference workspace databases and pages.',
  website: 'https://notion.so',
  testLabel: 'Verify integration token',
  fields: [
    { key: 'api_key', label: 'Internal integration secret', type: 'password', required: true, secret: true, placeholder: 'secret_...' },
    { key: 'database_id', label: 'Default database ID (optional)', type: 'text', required: false },
  ],
  async test(config) {
    const token = requireField(config.api_key, 'Notion integration secret');
    const res = await axios.get('https://api.notion.com/v1/users/me', {
      headers: { Authorization: `Bearer ${token}`, 'Notion-Version': '2022-06-28' },
      timeout: TIMEOUT,
    });
    if (res.data?.object === 'user' || res.data?.id) {
      return { ok: true, detail: `Verified Notion bot: ${res.data?.name || res.data?.bot?.owner?.type || 'integration'}`, meta: { id: res.data?.id } };
    }
    throw new Error('Notion did not confirm the token');
  },
};

const hubspot: ConnectorProvider = {
  id: 'hubspot',
  name: 'HubSpot',
  category: 'crm',
  description: 'Verify a HubSpot private app token so leads can be synced to your CRM.',
  website: 'https://hubspot.com',
  testLabel: 'Verify private app token',
  fields: [
    { key: 'private_app_token', label: 'Private app access token', type: 'password', required: true, secret: true, placeholder: 'pat-...' },
  ],
  async test(config) {
    const token = requireField(config.private_app_token, 'HubSpot private app token');
    const res = await axios.get('https://api.hubapi.com/crm/v3/objects/contacts?limit=1', {
      headers: { Authorization: `Bearer ${token}` },
      timeout: TIMEOUT,
    });
    if (res.status === 200) return { ok: true, detail: 'HubSpot accepted the token and returned contact access.' };
    throw new Error(`HubSpot responded HTTP ${res.status}`);
  },
};

const shopify: ConnectorProvider = {
  id: 'shopify',
  name: 'Shopify',
  category: 'commerce',
  description: 'Connect a Shopify store to read shop details and reference products.',
  website: 'https://shopify.com',
  testLabel: 'Verify store access',
  fields: [
    { key: 'store_domain', label: 'Store domain', type: 'text', required: true, placeholder: 'your-store.myshopify.com' },
    { key: 'admin_token', label: 'Admin API access token', type: 'password', required: true, secret: true, placeholder: 'shpat_...' },
  ],
  async test(config) {
    const domain = requireField(config.store_domain, 'Store domain').replace(/^https?:\/\//i, '').replace(/\/.*$/, '');
    if (!/^[a-z0-9][a-z0-9.-]*\.myshopify\.com$/i.test(domain)) throw new Error('Store domain must look like your-store.myshopify.com.');
    const token = requireField(config.admin_token, 'Admin API access token');
    const res = await axios.get(`https://${domain}/admin/api/2024-10/shop.json`, {
      headers: { 'X-Shopify-Access-Token': token },
      timeout: TIMEOUT,
    });
    if (res.data?.shop?.name) return { ok: true, detail: `Connected to ${res.data.shop.name}`, meta: { shop: res.data.shop.name } };
    throw new Error('Shopify did not return shop details');
  },
};

const stripe: ConnectorProvider = {
  id: 'stripe',
  name: 'Stripe',
  category: 'payments',
  description: 'Connect a Stripe account key to verify payment account context for billing follow-ups.',
  website: 'https://stripe.com',
  testLabel: 'Verify secret key',
  fields: [
    { key: 'secret_key', label: 'Secret key', type: 'password', required: true, secret: true, placeholder: 'sk_live_... or sk_test_...' },
  ],
  async test(config) {
    const key = requireField(config.secret_key, 'Stripe secret key');
    if (!/^sk_(live|test)_/.test(key)) throw new Error('Stripe secret keys start with sk_live_ or sk_test_.');
    const res = await axios.get('https://api.stripe.com/v1/balance', {
      headers: { Authorization: `Bearer ${key}` },
      timeout: TIMEOUT,
    });
    if (res.data?.object === 'balance') {
      return { ok: true, detail: `Stripe verified (${res.data.livemode ? 'live' : 'test'} mode)`, meta: { livemode: Boolean(res.data.livemode) } };
    }
    throw new Error('Stripe did not return a balance');
  },
};

const googleSheets: ConnectorProvider = {
  id: 'google_sheets',
  name: 'Google Sheets (Apps Script)',
  category: 'productivity',
  description: 'Send rows to Google Sheets through your own Apps Script web app URL (no Google OAuth app required).',
  website: 'https://sheets.google.com',
  testLabel: 'Send test row',
  fields: [
    {
      key: 'script_url',
      label: 'Apps Script web app URL',
      type: 'url',
      required: true,
      secret: true,
      placeholder: 'https://script.google.com/macros/s/.../exec',
      help: 'Deploy a Google Apps Script web app that accepts POST JSON with doPost(e).',
    },
    { key: 'shared_secret', label: 'Shared secret (optional)', type: 'password', required: false, secret: true },
  ],
  async test(config) {
    const url = requireField(config.script_url, 'Apps Script URL');
    if (!isPublicHttpsUrl(url) || !/script\.google\.com$/i.test(new URL(url).hostname)) {
      throw new Error('Enter a script.google.com web app URL.');
    }
    const payload: Record<string, any> = { event: 'connection.test', source: 'halo-halo', sent_at: new Date().toISOString() };
    if (config.shared_secret) payload.secret = String(config.shared_secret);
    const res = await axios.post(url, payload, {
      headers: { 'Content-Type': 'application/json' },
      timeout: TIMEOUT,
      maxRedirects: 5,
    });
    if (res.status >= 200 && res.status < 300) return { ok: true, detail: 'Apps Script accepted the test row.' };
    throw new Error(`Apps Script responded HTTP ${res.status}`);
  },
};

export const CONNECTORS: ConnectorProvider[] = [slack, webhook, telegram, notion, hubspot, shopify, stripe, googleSheets];

export function connectorById(id: string): ConnectorProvider | null {
  return CONNECTORS.find((c) => c.id === id) || null;
}

// ---------- Registry helpers ----------

export function connectorCatalogue() {
  return CONNECTORS.map((c) => ({
    id: c.id,
    name: c.name,
    category: c.category,
    description: c.description,
    website: c.website,
    testLabel: c.testLabel,
    fields: c.fields.map((f) => ({
      key: f.key,
      label: f.label,
      type: f.type,
      required: f.required,
      secret: Boolean(f.secret),
      placeholder: f.placeholder || '',
      help: f.help || '',
    })),
  }));
}

export function validateConnectorInput(provider: ConnectorProvider, input: any) {
  const rawConfig = input && typeof input === 'object' ? input : {};
  // Flat payload (field key -> value); secret fields are separated out.
  const config: Record<string, any> = {};
  const secrets: Record<string, any> = {};
  for (const field of provider.fields) {
    if (!(field.key in rawConfig)) continue;
    let value = rawConfig[field.key];
    if (value === undefined || value === null) continue;
    value = typeof value === 'string' ? value.trim() : value;
    if (value === '' || value === '***encrypted***') continue;
    if (typeof value === 'string' && value.length > 4000) throw new Error(`${field.label} is too long.`);
    if (field.type === 'url' && !/^https:\/\//i.test(String(value))) {
      // Every connector URL is called server-side, so only https is accepted.
      throw new Error(`${field.label} must start with https://`);
    }
    if (field.secret) secrets[field.key] = value;
    else config[field.key] = value;
  }
  return { config, secrets };
}

export function publicConnection(row: any, provider: ConnectorProvider | null) {
  return {
    provider: row.provider,
    provider_name: provider?.name || row.provider,
    connection_name: row.connection_name || provider?.name || row.provider,
    status: row.status,
    config: row.config || {},
    has_credentials: Boolean(row.credentials_encrypted),
    last_checked_at: row.last_checked_at,
    last_error: row.last_error,
    connected_at: row.connected_at,
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

export async function listConnections(tenantId: string) {
  try {
    const res = await pool.query('SELECT * FROM integration_connections WHERE tenant_id = $1 ORDER BY created_at', [tenantId]);
    return res.rows.map((row: any) => publicConnection(row, connectorById(row.provider)));
  } catch {
    return [];
  }
}

export async function getConnectionWithSecrets(tenantId: string, providerId: string) {
  const res = await pool.query('SELECT * FROM integration_connections WHERE tenant_id = $1 AND provider = $2', [tenantId, providerId]);
  const row = res.rows[0];
  if (!row) return null;
  let credentials: Record<string, any> = {};
  if (row.credentials_encrypted) {
    try {
      credentials = JSON.parse(decrypt(row.credentials_encrypted)) || {};
    } catch {
      credentials = {};
    }
  }
  return { row, credentials };
}

export async function saveConnection(
  tenantId: string,
  provider: ConnectorProvider,
  input: Record<string, any>,
  actorUserId: string
): Promise<{ connection: ReturnType<typeof publicConnection>; secretsChanged: boolean }> {
  const existing = await getConnectionWithSecrets(tenantId, provider.id);
  const incoming = validateConnectorInput(provider, input);

  // Required fields: accept values already stored so users don't re-enter secrets.
  const mergedConfig = { ...(existing?.row.config || {}), ...incoming.config };
  const mergedSecrets = { ...(existing?.credentials || {}), ...incoming.secrets };
  const missing = provider.fields.filter((f) => f.required && !(f.secret ? mergedSecrets[f.key] : mergedConfig[f.key]));
  if (missing.length > 0) {
    throw new Error(`Missing required field${missing.length > 1 ? 's' : ''}: ${missing.map((f) => f.label).join(', ')}`);
  }

  const credentialsEncrypted = encrypt(JSON.stringify(mergedSecrets));
  // Keep only non-secret config in the clear column.
  const clearConfig: Record<string, any> = {};
  for (const field of provider.fields) {
    if (!field.secret && mergedConfig[field.key] !== undefined) clearConfig[field.key] = mergedConfig[field.key];
    if (field.secret && mergedSecrets[field.key] !== undefined && field.type !== 'password') {
      // URLs marked secret (Slack/webhook/Apps Script) are omitted from clear config too.
    }
  }
  const status = existing?.row.status === 'connected' ? 'connected' : 'configured';
  const result = await pool.query(
    `INSERT INTO integration_connections
       (tenant_id, provider, connection_name, status, config, credentials_encrypted, last_error, updated_at)
     VALUES ($1, $2, $3, $4, $5, $6, NULL, NOW())
     ON CONFLICT (tenant_id, provider) DO UPDATE SET
       connection_name = EXCLUDED.connection_name,
       status = EXCLUDED.status,
       config = EXCLUDED.config,
       credentials_encrypted = EXCLUDED.credentials_encrypted,
       last_error = NULL,
       updated_at = NOW()
     RETURNING *`,
    [tenantId, provider.id, provider.name, status, JSON.stringify(clearConfig), credentialsEncrypted]
  );
  void actorUserId;
  return { connection: publicConnection(result.rows[0], provider), secretsChanged: Object.keys(incoming.secrets).length > 0 };
}

export async function testConnection(
  tenantId: string,
  provider: ConnectorProvider
): Promise<{ ok: boolean; detail: string; connection?: ReturnType<typeof publicConnection> }> {
  const stored = await getConnectionWithSecrets(tenantId, provider.id);
  if (!stored) return { ok: false, detail: 'Save the connection before testing it.' };
  const { row } = stored;
  const fullConfig = { ...(row.config || {}), ...stored.credentials };
  try {
    const result = await provider.test(fullConfig, stored.credentials);
    const updated = await pool.query(
      `UPDATE integration_connections
       SET status = $1, last_checked_at = NOW(), last_error = $2,
           connected_at = CASE WHEN $1 = 'connected' THEN COALESCE(connected_at, NOW()) ELSE connected_at END,
           updated_at = NOW()
       WHERE tenant_id = $3 AND provider = $4 RETURNING *`,
      [result.ok ? 'connected' : 'error', result.ok ? null : result.detail, tenantId, provider.id]
    );
    return { ok: result.ok, detail: result.detail, connection: publicConnection(updated.rows[0] || row, provider) };
  } catch (err: any) {
    const detail = errorDetail(err);
    const updated = await pool.query(
      `UPDATE integration_connections
       SET status = 'error', last_checked_at = NOW(), last_error = $1, updated_at = NOW()
       WHERE tenant_id = $2 AND provider = $3 RETURNING *`,
      [detail, tenantId, provider.id]
    );
    return { ok: false, detail, connection: publicConnection(updated.rows[0] || row, provider) };
  }
}

export async function deleteConnection(tenantId: string, providerId: string): Promise<boolean> {
  const res = await pool.query('DELETE FROM integration_connections WHERE tenant_id = $1 AND provider = $2 RETURNING id', [
    tenantId,
    providerId,
  ]);
  return res.rows.length > 0;
}

// Runtime lookup for other services (workflow steps, future tool actions):
// only returns full credentials for a connected integration.
export async function getConnectedIntegration(tenantId: string, providerId: string) {
  const provider = connectorById(providerId);
  if (!provider) return null;
  const stored = await getConnectionWithSecrets(tenantId, providerId);
  if (!stored || stored.row.status !== 'connected') return null;
  return { provider, config: { ...(stored.row.config || {}), ...stored.credentials } };
}
