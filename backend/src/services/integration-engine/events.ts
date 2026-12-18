import crypto from 'crypto';
import { authorizedRequest, connectionState } from './auth';
import { resolveDefinitionForTenant } from './executor';
import { backoffMs, defaultTransport } from './http';
import { openCredentials, redact, truncateJson } from './vault';
import { resetRegistryForTests, ensureDiscovered } from './registry';
import type { EventRecord, IntegrationRepository } from './repository';
import type { AdapterContext, AuthType, HttpTransport } from './types';

// Inbound integration events.
//  * The tenant is resolved ONLY from the connection's unguessable webhook
//    token, never from the request body.
//  * Signatures are verified with HMAC-SHA256 + timingSafeEqual before anything
//    is stored. Events without a valid signature are rejected and not stored.
//  * Dedupe is idempotent on (tenant, provider, external_id).
//  * Delivery to automations happens asynchronously in processDueEvents();
//    failures retry with exponential backoff and move to the DLQ after 5 tries.

export interface ReceiveEventInput {
  repo: IntegrationRepository;
  provider: string;
  token: string;
  headers: Record<string, any>;
  rawBody: string | Buffer;
  payload: any;
  now?: () => number;
}

export interface ReceiveEventResult {
  httpStatus: number;
  body: Record<string, any>;
  duplicate?: boolean;
  eventId?: string | null;
}

function normalizedHeaders(headers: Record<string, any>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(headers || {})) {
    if (v === undefined || v === null) continue;
    out[k.toLowerCase()] = Array.isArray(v) ? String(v[0] ?? '') : String(v);
  }
  return out;
}

export function computeEventSignature(secret: string, rawBody: string | Buffer): string {
  const hmac = crypto.createHmac('sha256', String(secret || '')).update(rawBody);
  return `sha256=${hmac.digest('hex')}`;
}

function hexToBuffer(value: string): Buffer | null {
  const hex = value.trim().replace(/^sha256=/i, '');
  if (!/^[0-9a-f]{64}$/i.test(hex)) return null;
  try {
    const buf = Buffer.from(hex, 'hex');
    return buf.length === 32 ? buf : null;
  } catch {
    return null;
  }
}

// Accepts the signature from any of the common headers. The header may carry
// "sha256=<hex>" or a bare hex digest. Comparison is constant-time.
export function verifyEventSignature(rawBody: string | Buffer, headers: Record<string, any>, secret: string): boolean {
  if (!secret) return false;
  const h = normalizedHeaders(headers);
  const candidates = [
    h['x-halo-signature'],
    h['x-hub-signature-256'],
    h['x-webhook-signature'],
    h['x-signature'],
  ].filter((v): v is string => Boolean(v && v.trim()));
  if (candidates.length === 0) return false;
  const body = Buffer.isBuffer(rawBody) ? rawBody : Buffer.from(String(rawBody ?? ''), 'utf8');
  const expected = crypto.createHmac('sha256', secret).update(body).digest();
  for (const candidate of candidates) {
    // Some providers send comma-separated signatures; accept any matching one.
    for (const part of candidate.split(',')) {
      const provided = hexToBuffer(part);
      if (provided && provided.length === expected.length && crypto.timingSafeEqual(provided, expected)) return true;
    }
  }
  return false;
}

function cleanEventType(value: any): string {
  const raw = typeof value === 'string' ? value.trim() : '';
  const cleaned = raw.replace(/[^A-Za-z0-9_.:-]/g, '').slice(0, 100);
  return cleaned || 'integration.event';
}

export function eventExternalId(headers: Record<string, any>, payload: any, rawBody: string | Buffer): string {
  const h = normalizedHeaders(headers);
  const fromHeader = h['x-idempotency-key'] || h['x-event-id'] || h['x-delivery-id'] || h['x-webhook-id'] || '';
  if (fromHeader.trim()) return fromHeader.trim().slice(0, 200);
  if (payload && typeof payload === 'object') {
    const fromBody = payload.id ?? payload.event_id ?? payload.delivery_id;
    if (typeof fromBody === 'string' || typeof fromBody === 'number') {
      const s = String(fromBody).trim();
      if (s) return s.slice(0, 200);
    }
  }
  const body = Buffer.isBuffer(rawBody) ? rawBody : Buffer.from(String(rawBody ?? ''), 'utf8');
  return crypto.createHash('sha256').update(body).digest('hex');
}

function signingSecretFor(secrets: Record<string, any>): string {
  for (const key of ['webhook_secret', 'signing_secret', 'inbound_secret', 'secret']) {
    const value = secrets?.[key];
    if (typeof value === 'string' && value.trim()) return value.trim();
  }
  return '';
}

async function safeAudit(
  repo: IntegrationRepository,
  tenantId: string,
  provider: string | null,
  action: string,
  detail: Record<string, any>
): Promise<void> {
  try {
    await repo.audit({
      tenant_id: tenantId,
      provider,
      actor_user_id: null,
      actor_type: 'system',
      action,
      detail: redact(detail || {}),
    });
  } catch {
    // Audit must never break event intake.
  }
}

// Fast, side-effect-light intake called by the public route. Returns 202 on
// first receipt and on duplicates; 4xx for unknown destinations or bad
// signatures. Nothing is stored for rejected deliveries.
export async function receiveEvent(input: ReceiveEventInput): Promise<ReceiveEventResult> {
  ensureDiscovered();
  const provider = String(input.provider || '').trim();
  const token = String(input.token || '').trim();
  if (!provider || !token) return { httpStatus: 400, body: { error: 'Missing event token.' } };

  const conn = await input.repo.findConnectionByWebhookToken(token).catch(() => null);
  // Tokens are unguessable; compare the provider too so a token cannot be
  // replayed against a different provider path.
  if (!conn || conn.provider !== provider) return { httpStatus: 404, body: { error: 'Unknown event destination.' } };

  const state = connectionState(conn, (input.now || Date.now)());
  if (state === 'disabled') {
    return { httpStatus: 410, body: { error: 'This integration has been disconnected.' } };
  }
  if (state !== 'connected') {
    return { httpStatus: 409, body: { error: 'This integration is not connected.' } };
  }

  const secrets = openCredentials(conn.credentials_encrypted);
  const secret = signingSecretFor(secrets);
  if (!secret) {
    await safeAudit(input.repo, conn.tenant_id, conn.provider, 'event_rejected', { reason: 'no_signing_secret' });
    return { httpStatus: 401, body: { error: 'Event signing secret is not configured for this connection.' } };
  }
  if (!verifyEventSignature(input.rawBody, input.headers, secret)) {
    await safeAudit(input.repo, conn.tenant_id, conn.provider, 'event_rejected', { reason: 'invalid_signature' });
    return { httpStatus: 401, body: { error: 'Invalid event signature.' } };
  }

  const payload = input.payload && typeof input.payload === 'object' && !Array.isArray(input.payload)
    ? input.payload
    : { value: input.payload ?? null };
  const externalId = eventExternalId(input.headers, payload, input.rawBody);
  const eventType = cleanEventType(payload.type ?? payload.event);
  const stored = await input.repo.insertEvent({
    tenantId: conn.tenant_id,
    provider: conn.provider,
    externalId,
    eventType,
    payload: truncateJson(redact(payload), 16000),
    signatureValid: true,
  });
  if (!stored.inserted) {
    return { httpStatus: 202, body: { accepted: true, duplicate: true, event_id: null }, duplicate: true, eventId: null };
  }
  await safeAudit(input.repo, conn.tenant_id, conn.provider, 'event_received', {
    event_id: stored.id,
    external_id: externalId,
    event_type: eventType,
  });
  return { httpStatus: 202, body: { accepted: true, duplicate: false, event_id: stored.id }, duplicate: false, eventId: stored.id };
}

export interface ProcessEventsDeps {
  repo: IntegrationRepository;
  transport?: HttpTransport;
  loadSettings?: (tenantId: string) => Promise<Record<string, any> | null>;
  emitEvent?: (
    tenantId: string,
    eventType: string,
    eventKey: string,
    payload: Record<string, any>
  ) => Promise<{ duplicate: boolean; eventId: string | null; runs: string[] }> | any;
  log?: (level: 'info' | 'warn' | 'error', tenantId: string, provider: string, message: string, context?: Record<string, any>) => void;
  now?: () => number;
  rand?: () => number;
  limit?: number;
  maxAttempts?: number;
}

export interface ProcessEventsResult {
  processed: number;
  failed: number;
  dlq: number;
}

const DEFAULT_MAX_ATTEMPTS = 5;

async function markDeadLetter(
  deps: ProcessEventsDeps,
  event: EventRecord,
  error: string,
  attempts: number
): Promise<void> {
  await deps.repo.updateEvent(event.id, {
    status: 'dlq',
    attempts,
    lastError: error.slice(0, 300),
    nextAttemptAt: new Date((deps.now || Date.now)()).toISOString(),
  });
  await safeAudit(deps.repo, event.tenant_id, event.provider, 'event_dlq', {
    event_id: event.id,
    external_id: event.external_id,
    attempts,
    error: error.slice(0, 200),
  });
}

async function processOne(deps: ProcessEventsDeps, event: EventRecord): Promise<'processed' | 'failed' | 'dlq'> {
  const now = deps.now || Date.now;
  const rand = deps.rand || Math.random;
  const transport = deps.transport || defaultTransport;
  const maxAttempts = Math.max(1, deps.maxAttempts ?? DEFAULT_MAX_ATTEMPTS);
  const attempts = event.attempts + 1;

  try {
    const conn = await deps.repo.getConnection(event.tenant_id, event.provider);
    if (!conn || connectionState(conn, now()) !== 'connected') {
      await markDeadLetter(deps, event, 'Integration connection is unavailable.', attempts);
      return 'dlq';
    }
    const def = await resolveDefinitionForTenant(deps.repo, event.tenant_id, event.provider);
    if (!def) {
      await markDeadLetter(deps, event, 'No integration definition is registered for this provider.', attempts);
      return 'dlq';
    }

    const settings = deps.loadSettings ? await deps.loadSettings(event.tenant_id).catch(() => null) : null;
    const secrets = openCredentials(conn.credentials_encrypted);
    const config: Record<string, any> = { ...(conn.config || {}) };
    if (def.baseUrl) config.base_url = def.baseUrl;
    const authType = (conn.auth_type && def.authTypes.includes(conn.auth_type as AuthType)
      ? conn.auth_type
      : def.authTypes[0] || 'none') as AuthType;
    const ctx: AdapterContext = {
      tenantId: event.tenant_id,
      provider: def.id,
      config,
      secrets,
      authType,
      transport,
      request: authorizedRequest(transport, { type: authType, secrets, config }, 10000),
      settings,
    };

    let eventType = event.event_type;
    let payload = event.payload;
    if (def.handleEvent) {
      const handled = await def.handleEvent({ ...ctx, eventType, payload, headers: {} });
      if (handled && typeof handled === 'object') {
        eventType = cleanEventType(handled.eventType || eventType);
        payload = handled.payload ?? payload;
      }
    }

    if (deps.emitEvent) {
      await deps.emitEvent(event.tenant_id, 'integration.event', `integration:${event.id}`, {
        provider: event.provider,
        event_id: event.id,
        event_type: eventType,
        external_id: event.external_id,
        data: payload,
      });
    }

    await deps.repo.updateEvent(event.id, {
      status: 'processed',
      attempts,
      processed: true,
      lastError: null,
      eventType,
    });
    await safeAudit(deps.repo, event.tenant_id, event.provider, 'event_processed', {
      event_id: event.id,
      external_id: event.external_id,
      event_type: eventType,
      attempts,
    });
    return 'processed';
  } catch (err: any) {
    const message = String(err?.message || 'Event processing failed').replace(/\s+/g, ' ').slice(0, 240);
    try {
      if (attempts >= maxAttempts) {
        await markDeadLetter(deps, event, message, attempts);
        return 'dlq';
      }
      const delay = backoffMs(attempts, 500, 15000, rand);
      await deps.repo.updateEvent(event.id, {
        status: 'failed',
        attempts,
        nextAttemptAt: new Date(now() + delay).toISOString(),
        lastError: message,
      });
      await safeAudit(deps.repo, event.tenant_id, event.provider, 'event_failed', {
        event_id: event.id,
        attempts,
        next_attempt_in_ms: delay,
        error: message,
      });
      if (deps.log) {
        try {
          deps.log('warn', event.tenant_id, event.provider, 'Inbound integration event failed; will retry', {
            event_id: event.id,
            attempts,
            next_attempt_in_ms: delay,
          });
        } catch {
          // logging must never break processing
        }
      }
      return 'failed';
    } catch {
      return 'failed';
    }
  }
}

// Drains due events. Called from the cron tick and safe to call concurrently:
// updateEvent is last-writer-wins and automation dedupes on the event id.
export async function processDueEvents(deps: ProcessEventsDeps): Promise<ProcessEventsResult> {
  ensureDiscovered();
  const limit = Math.min(Math.max(Number(deps.limit) || 25, 1), 200);
  const due = await deps.repo.listDueEvents(limit);
  const result: ProcessEventsResult = { processed: 0, failed: 0, dlq: 0 };
  for (const event of due) {
    const outcome = await processOne(deps, event);
    result[outcome] += 1;
  }
  return result;
}

export { resetRegistryForTests };
