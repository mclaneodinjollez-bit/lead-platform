import crypto from 'crypto';
import pool from '../db/connection';
import config from '../config';

// Email unsubscribe + suppression helpers.
//
// Signed links follow the same pattern as transactional email providers:
// an HMAC-signed token carries only the tenant id, recipient address and an
// optional expiry. No database access is needed to verify a link, and a token
// for one recipient can never unsubscribe another address or workspace.
//
// Concepts inspired by lead-connect's unsubscribe module; implementation is
// original to Halo Halo (lead-connect ships without a license file).

export interface UnsubscribePayload {
  tenantId: string;
  email: string;
  /** Unix seconds. Missing means the link never expires. */
  exp?: number;
}

export class UnsubscribeTokenError extends Error {
  code: 'invalid' | 'expired';

  constructor(message: string, code: 'invalid' | 'expired' = 'invalid') {
    super(message);
    this.name = 'UnsubscribeTokenError';
    this.code = code;
  }
}

export function normalizeEmail(value: unknown): string {
  return String(value ?? '').trim().toLowerCase().slice(0, 320);
}

function safeEqual(a: string, b: string): boolean {
  const left = Buffer.from(a, 'utf8');
  const right = Buffer.from(b, 'utf8');
  return left.length === right.length && left.length > 0 && crypto.timingSafeEqual(left, right);
}

/** Derive the signing key from ENCRYPTION_KEY with a domain-separation label. */
export function unsubscribeSecret(secret: string = config.encryptionKey || ''): string {
  const base = String(secret || '').trim() || 'halo-halo-dev-unsubscribe-secret';
  return crypto.createHmac('sha256', base).update('halo-halo:email-unsubscribe:v1').digest('hex');
}

export function signUnsubscribeToken(payload: UnsubscribePayload, secret: string): string {
  const email = normalizeEmail(payload.email);
  if (!payload.tenantId || !email) throw new Error('Unsubscribe token needs tenantId and email');
  const claims: Record<string, unknown> = { t: payload.tenantId, e: email };
  if (typeof payload.exp === 'number' && Number.isFinite(payload.exp)) claims.exp = Math.floor(payload.exp);
  const body = Buffer.from(JSON.stringify(claims), 'utf8').toString('base64url');
  const signature = crypto.createHmac('sha256', secret).update(body, 'utf8').digest('base64url');
  return `${body}.${signature}`;
}

export function verifyUnsubscribeToken(
  token: string,
  secret: string,
  nowMs: number = Date.now()
): UnsubscribePayload {
  const parts = String(token ?? '').split('.');
  if (parts.length !== 2 || !parts[0] || !parts[1]) {
    throw new UnsubscribeTokenError('Invalid unsubscribe link');
  }
  const [body, signature] = parts;
  const expected = crypto.createHmac('sha256', secret).update(body, 'utf8').digest('base64url');
  if (!safeEqual(signature, expected)) {
    throw new UnsubscribeTokenError('Invalid unsubscribe link');
  }
  let claims: any;
  try {
    claims = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
  } catch {
    throw new UnsubscribeTokenError('Invalid unsubscribe link');
  }
  const tenantId = typeof claims?.t === 'string' ? claims.t : '';
  const email = normalizeEmail(claims?.e);
  if (!tenantId || !email || !email.includes('@')) {
    throw new UnsubscribeTokenError('Invalid unsubscribe link');
  }
  if (typeof claims?.exp === 'number' && claims.exp * 1000 < nowMs) {
    throw new UnsubscribeTokenError('Unsubscribe link has expired', 'expired');
  }
  return {
    tenantId,
    email,
    exp: typeof claims?.exp === 'number' ? claims.exp : undefined,
  };
}

export function buildUnsubscribeUrl(
  baseUrl: string,
  tenantId: string,
  email: string,
  secret: string,
  options: { nowMs?: number; ttlDays?: number } = {}
): string {
  const base = String(baseUrl || '').trim().replace(/\/+$/, '');
  if (!base) throw new Error('A public base URL is required for unsubscribe links');
  const ttlDays = options.ttlDays ?? 365;
  const nowMs = options.nowMs ?? Date.now();
  const payload: UnsubscribePayload = { tenantId, email: normalizeEmail(email) };
  if (ttlDays > 0) payload.exp = Math.floor(nowMs / 1000) + Math.round(ttlDays * 86400);
  const token = signUnsubscribeToken(payload, secret);
  return `${base}/api/compliance/unsubscribe?token=${encodeURIComponent(token)}`;
}

export function unsubscribeHeaders(url: string): Record<string, string> {
  return {
    'List-Unsubscribe': `<${url}>`,
    'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
  };
}

function escapeHtml(value: string): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

const TEXT_FOOTER = '\n\n--\nTo stop receiving these emails, unsubscribe here: {{url}}';
const HTML_FOOTER =
  '<p style="font-size:12px;color:#666">Don\'t want these emails? <a href="{{url}}">Unsubscribe</a>.</p>';

/**
 * Append a visible unsubscribe footer to both HTML and plain-text bodies.
 * A body that already contains the link is left untouched.
 */
export function appendUnsubscribeFooter(
  message: { html?: string; text?: string },
  url: string,
  options: { footerText?: string; footerHtml?: string } = {}
): { html?: string; text?: string } {
  const escapedUrl = escapeHtml(url);
  const textFooter = (options.footerText ?? TEXT_FOOTER).replace(/\{\{url\}\}/g, url);
  const htmlFooter = (options.footerHtml ?? HTML_FOOTER).replace(/\{\{url\}\}/g, escapedUrl);

  const text =
    message.text !== undefined && !message.text.includes(url)
      ? message.text + textFooter
      : message.text;
  const html =
    message.html !== undefined &&
    !message.html.includes(url) &&
    !message.html.includes(escapedUrl)
      ? message.html + htmlFooter
      : message.html;

  return { html, text };
}

// ---------------------------------------------------------------------------
// Suppression list + lead opt-out (database-backed)
// ---------------------------------------------------------------------------

export async function isEmailSuppressed(tenantId: string, email: string): Promise<boolean> {
  const address = normalizeEmail(email);
  if (!tenantId || !address) return false;
  const res = await pool.query(
    `SELECT 1 FROM message_suppressions
     WHERE tenant_id = $1 AND channel = 'email' AND address = $2
     LIMIT 1`,
    [tenantId, address]
  );
  return res.rows.length > 0;
}

export async function applyEmailUnsubscribe(
  tenantId: string,
  email: string
): Promise<{ suppressed: true; updatedLeads: number }> {
  const address = normalizeEmail(email);
  if (!tenantId || !address) throw new Error('A tenant and email address are required');

  await pool.query(
    `INSERT INTO message_suppressions (tenant_id, channel, address, reason)
     VALUES ($1, 'email', $2, 'unsubscribe')
     ON CONFLICT (tenant_id, channel, address) DO NOTHING`,
    [tenantId, address]
  );

  // Keep the lead records consistent with the workspace-wide suppression:
  // opted-out leads are skipped by follow-ups, automations and requirement sends.
  const updated = await pool.query(
    `UPDATE leads
        SET opted_out = TRUE,
            opted_out_at = COALESCE(opted_out_at, NOW()),
            status = 'opted_out',
            last_activity_at = NOW(),
            updated_at = NOW()
      WHERE tenant_id = $1
        AND lower(email) = $2
        AND (opted_out IS NOT TRUE OR status <> 'opted_out')
      RETURNING id`,
    [tenantId, address]
  );

  for (const row of updated.rows) {
    await pool
      .query(
        `INSERT INTO lead_activities (tenant_id, lead_id, activity_type, description)
         VALUES ($1, $2, 'lead_opted_out', 'Lead unsubscribed from email')`,
        [tenantId, row.id]
      )
      .catch(() => undefined);
  }

  return { suppressed: true, updatedLeads: updated.rows.length };
}

/** Looks up the tenant an unsubscribe token belongs to without exposing it. */
export function unsubscribeLinkBase(): string {
  return String(config.baseUrl || config.frontendUrl || '').replace(/\/+$/, '');
}

export function maskEmail(email: string): string {
  const address = normalizeEmail(email);
  const at = address.indexOf('@');
  if (at <= 0) return '***';
  const local = address.slice(0, at);
  const domain = address.slice(at + 1);
  return `${local.slice(0, 1)}***@${domain}`;
}
