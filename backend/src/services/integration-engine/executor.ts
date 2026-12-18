import crypto from 'crypto';
import {
  CONNECTION_STATE_LABEL,
  authorizedRequest,
  connectionState,
  refreshOAuthSecrets,
  type AuthContext,
} from './auth';
import { backoffMs, defaultTransport, providerErrorMessage, sleep as realSleep } from './http';
import { effectiveLimits, checkRateLimit, evaluatePermission, isCircuitOpen, shouldRetry } from './policy';
import { getIntegration } from './registry';
import { buildCustomDefinition, customKeyFromProvider, customProviderId } from './custom';
import {
  MASKED_SECRET,
  ValidationError,
  isMasked,
  type ActionOutcome,
  type AdapterContext,
  type AuthType,
  type ConfigField,
  type ConnectionState,
  type HttpTransport,
  type IntegrationActionSpec,
  type IntegrationDefinition,
  type UsageMeta,
} from './types';
import {
  mergeSecrets,
  openCredentials,
  redact,
  sealCredentials,
  truncateJson,
} from './vault';
import type {
  ApprovalRecord,
  ConnectionRecord,
  ExecutionRow,
  IntegrationRepository,
  PermissionRecord,
} from './repository';

// Universal execution engine: connect + live verify, execute with permissions,
// approval gates, rate limits, circuit breaker, retries, idempotency and full
// redacted execution history. All I/O is injected through ExecutorDeps so the
// acceptance tests run against an in-memory repository and stub transport.

export interface ExecutorDeps {
  repo: IntegrationRepository;
  transport?: HttpTransport;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
  rand?: () => number;
  loadSettings?: (tenantId: string) => Promise<Record<string, any> | null>;
  onUsage?: (tenantId: string, usage: UsageMeta, meta: { provider: string; agentId?: string | null; executionId: string }) => Promise<void> | void;
  log?: (level: 'info' | 'warn' | 'error', tenantId: string, provider: string, message: string, context?: Record<string, any>) => void;
  circuit?: { threshold?: number; cooldownMs?: number; windowMs?: number };
}

export interface PublicConnection {
  provider: string;
  connection_name: string | null;
  status: ConnectionState;
  state_label: string;
  raw_status: string;
  config: Record<string, any>;
  has_credentials: boolean;
  auth_type: string | null;
  token_expires_at: string | null;
  scopes: any;
  last_checked_at: string | null;
  last_verified_at: string | null;
  last_error: string | null;
  connected_at: string | null;
  disabled_at?: string | null;
  created_at?: string;
  updated_at?: string;
  has_webhook_token: boolean;
  webhook_token?: string | null;
}

export interface ConnectInput {
  tenantId: string;
  provider: string;
  userId?: string | null;
  connectionName?: string | null;
  values?: Record<string, any>;
  config?: Record<string, any>;
  secrets?: Record<string, any>;
  scopes?: string[];
  metadata?: Record<string, any>;
}

export interface ConnectResult {
  ok: boolean;
  detail: string;
  state: ConnectionState | 'not_connected';
  connection: PublicConnection | null;
  created?: boolean;
}

export interface VerifyResultPublic {
  ok: boolean;
  detail: string;
  state: ConnectionState;
  connection: PublicConnection | null;
}

export interface ExecuteInput {
  tenantId: string;
  provider: string;
  action: string;
  args?: any;
  agentId?: string | null;
  userId?: string | null;
  runId?: string | null;
  approvalId?: string | null;
  idempotencyKey?: string | null;
  source?: 'agent' | 'manual' | 'workflow' | 'api' | 'approval';
}

export interface ExecuteResult {
  status: 'completed' | 'failed' | 'denied' | 'awaiting_approval' | 'rate_limited' | 'circuit_open' | 'reauth_required';
  executionId: string;
  approvalId?: string | null;
  data?: any;
  detail?: string;
  error?: string;
  httpStatus?: number | null;
  latencyMs?: number;
  attempts?: number;
  cached?: boolean;
  retryAfterSeconds?: number;
}

export function publicConnection(
  row: ConnectionRecord | null | undefined,
  opts: { includeWebhookToken?: boolean } = {}
): PublicConnection | null {
  if (!row) return null;
  const state = connectionState(row);
  return {
    provider: row.provider,
    connection_name: row.connection_name || null,
    status: state,
    state_label: CONNECTION_STATE_LABEL[state],
    raw_status: row.status,
    config: row.config || {},
    has_credentials: Boolean(row.credentials_encrypted),
    auth_type: row.auth_type || null,
    token_expires_at: row.token_expires_at || null,
    scopes: row.scopes || [],
    last_checked_at: row.last_checked_at || null,
    last_verified_at: row.last_verified_at || null,
    last_error: row.last_error || null,
    connected_at: row.connected_at || null,
    disabled_at: row.disabled_at || null,
    created_at: row.created_at,
    updated_at: row.updated_at,
    has_webhook_token: Boolean(row.webhook_token),
    ...(opts.includeWebhookToken ? { webhook_token: row.webhook_token || null } : {}),
  };
}

export function safeErrorDetail(err: any, fallback = 'Action failed'): string {
  const raw = String(err?.message || fallback);
  return raw
    .replace(/Bearer\s+[A-Za-z0-9._|~+/=-]{8,}/gi, 'Bearer [redacted]')
    .replace(/\b(sk|pk|rk|whsec|shpat|pat|EAAG|AIza)[A-Za-z0-9_-]{10,}\b/g, '[redacted]')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 300);
}

function pickValues(input: ConnectInput): Record<string, any> {
  const out: Record<string, any> = {};
  const assign = (obj: any) => {
    if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return;
    for (const [k, v] of Object.entries(obj)) {
      if (k === '__proto__' || k === 'constructor' || k === 'prototype') continue;
      out[k] = v;
    }
  };
  assign(input.config);
  assign(input.secrets);
  assign(input.values);
  return out;
}

function mergeConnectionFields(
  def: IntegrationDefinition,
  incoming: Record<string, any>,
  existingConfig: Record<string, any>,
  existingSecrets: Record<string, any>
): { config: Record<string, any>; secrets: Record<string, any> } {
  const config: Record<string, any> = { ...existingConfig };
  const secrets: Record<string, any> = { ...existingSecrets };
  for (const field of def.fields) {
    const has = Object.prototype.hasOwnProperty.call(incoming, field.key);
    if (has) {
      const value = incoming[field.key];
      if (field.secret) {
        if (value === undefined || value === null) continue;
        if (typeof value === 'string' && (value.trim() === '' || value.trim() === MASKED_SECRET || isMasked(value))) continue;
        secrets[field.key] = typeof value === 'string' ? value.trim() : value;
      } else if (value !== undefined) {
        config[field.key] = typeof value === 'string' ? value.trim() : value;
      }
    }
    if (!field.secret && config[field.key] === undefined && field.default !== undefined) {
      config[field.key] = field.default;
    }
  }
  // Base URL of a custom API comes from the tenant definition, never from the
  // free-form connection payload (prevents redirecting saved credentials).
  if (def.baseUrl) config.base_url = def.baseUrl;
  return { config, secrets };
}

export function validateRequiredFields(
  def: IntegrationDefinition,
  config: Record<string, any>,
  secrets: Record<string, any>
): void {
  const missing: string[] = [];
  for (const field of def.fields) {
    if (!field.required) continue;
    const value = field.secret ? secrets[field.key] : config[field.key];
    if (value === undefined || value === null || String(value).trim() === '') missing.push(field.label);
  }
  if (missing.length > 0) {
    throw new ValidationError(`Missing required field${missing.length > 1 ? 's' : ''}: ${missing.join(', ')}`);
  }
  // Custom headers stored as JSON text must parse as an object of strings.
  if (secrets.headers !== undefined && typeof secrets.headers === 'string') {
    try {
      const parsed = JSON.parse(secrets.headers);
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('not object');
    } catch {
      throw new ValidationError('Custom headers must be a valid JSON object of header names to values.');
    }
  }
}

export async function resolveDefinitionForTenant(
  repo: IntegrationRepository,
  tenantId: string,
  provider: string
): Promise<IntegrationDefinition | null> {
  const key = customKeyFromProvider(provider);
  if (key) {
    const row = await repo.getCustomIntegration(tenantId, key);
    return row ? buildCustomDefinition(row) : null;
  }
  return getIntegration(provider);
}

export function createExecutor(deps: ExecutorDeps) {
  const repo = deps.repo;
  const transport: HttpTransport = deps.transport || defaultTransport;
  const now = deps.now || (() => Date.now());
  const sleep = deps.sleep || realSleep;
  const rand = deps.rand || Math.random;
  const circuit = {
    threshold: deps.circuit?.threshold ?? 5,
    cooldownMs: deps.circuit?.cooldownMs ?? 60_000,
    windowMs: deps.circuit?.windowMs ?? 300_000,
  };

  const emitLog = (
    level: 'info' | 'warn' | 'error',
    tenantId: string,
    provider: string,
    message: string,
    context: Record<string, any> = {}
  ) => {
    try {
      if (deps.log) deps.log(level, tenantId, provider, message, context);
    } catch {
      // logging must never break a flow
    }
  };

  async function audit(
    tenantId: string,
    provider: string | null,
    actorUserId: string | null,
    actorType: string,
    action: string,
    detail: Record<string, any> = {}
  ): Promise<void> {
    await repo.audit({
      tenant_id: tenantId,
      provider,
      actor_user_id: actorUserId,
      actor_type: actorType,
      action,
      detail: redact(detail || {}),
    });
  }

  async function resolveDefinition(tenantId: string, provider: string): Promise<IntegrationDefinition | null> {
    return resolveDefinitionForTenant(repo, tenantId, provider);
  }

  function authTypeFor(def: IntegrationDefinition, row?: ConnectionRecord | null): AuthType {
    const stored = row?.auth_type && def.authTypes.includes(row.auth_type as AuthType) ? (row.auth_type as AuthType) : null;
    return stored || def.authTypes[0] || 'none';
  }

  async function buildContext(
    def: IntegrationDefinition,
    tenantId: string,
    config: Record<string, any>,
    secrets: Record<string, any>,
    authType: AuthType,
    timeoutMs?: number,
    idempotencyKey?: string
  ): Promise<AdapterContext> {
    const settings = deps.loadSettings ? await deps.loadSettings(tenantId).catch(() => null) : null;
    const mergedConfig: Record<string, any> = { ...config };
    if (def.baseUrl) mergedConfig.base_url = def.baseUrl;
    const auth: AuthContext = { type: authType, secrets, config: mergedConfig };
    return {
      tenantId,
      provider: def.id,
      config: mergedConfig,
      secrets,
      authType,
      transport,
      request: authorizedRequest(transport, auth, timeoutMs),
      settings,
      idempotencyKey,
    };
  }

  async function runVerify(def: IntegrationDefinition, ctx: AdapterContext) {
    try {
      const result = await def.verify(ctx);
      return {
        ok: Boolean(result?.ok),
        detail: String(result?.detail || (result?.ok ? 'Verified' : 'Verification failed')).slice(0, 300),
        meta: result?.meta,
        status: result?.status,
        tokenExpiresAt: result?.tokenExpiresAt,
      };
    } catch (err: any) {
      return { ok: false, detail: safeErrorDetail(err, 'Verification failed'), meta: undefined, status: undefined, tokenExpiresAt: undefined };
    }
  }

  // ---------- Connection lifecycle ----------

  async function connect(input: ConnectInput): Promise<ConnectResult> {
    const def = await resolveDefinition(input.tenantId, input.provider);
    if (!def) throw new ValidationError('Unknown integration provider.');
    const existing = await repo.getConnection(input.tenantId, input.provider);
    const existingConfig = existing?.config || {};
    const existingSecrets = openCredentials(existing?.credentials_encrypted);
    const incoming = pickValues(input);
    const { config, secrets } = mergeConnectionFields(def, incoming, existingConfig, existingSecrets);
    validateRequiredFields(def, config, secrets);

    const authType = authTypeFor(def, existing);
    const ctx = await buildContext(def, input.tenantId, config, secrets, authType);
    const check = await runVerify(def, ctx);
    const actorId = input.userId || null;
    const wasConnected = connectionState(existing) === 'connected';

    if (!check.ok) {
      // A failed verification never replaces or damages a working connection.
      if (!wasConnected) {
        await audit(input.tenantId, def.id, actorId, 'user', 'connect_failed', {
          provider: def.id,
          detail: check.detail,
          had_connection: Boolean(existing),
        });
        emitLog('warn', input.tenantId, def.id, `Connection verification failed for ${def.name}`, { detail: check.detail });
      }
      const state = wasConnected ? 'connected' : existing ? connectionState(existing) : 'not_connected';
      return {
        ok: false,
        detail: check.detail,
        state,
        connection: publicConnection(existing),
      };
    }

    const webhookToken =
      existing?.webhook_token || (def.triggers && def.triggers.length > 0 ? crypto.randomBytes(24).toString('hex') : null);
    const saved = await repo.upsertConnection({
      tenantId: input.tenantId,
      provider: def.id,
      connectionName: input.connectionName || existing?.connection_name || def.name,
      status: 'connected',
      config,
      credentialsEncrypted: sealCredentials(secrets),
      authType,
      authStatus: 'verified',
      tokenExpiresAt: check.tokenExpiresAt ?? null,
      webhookToken,
      scopes: input.scopes || (Array.isArray(existing?.scopes) ? existing!.scopes : []),
      lastError: null,
      connectedBy: actorId,
      metadata: { ...(existing?.metadata || {}), ...(check.meta || {}), ...(input.metadata || {}), verified_detail: check.detail },
    });
    await audit(input.tenantId, def.id, actorId, 'user', 'connect', {
      provider: def.id,
      detail: check.detail,
      credentials_rotated: Boolean(existing?.credentials_encrypted),
    });
    emitLog('info', input.tenantId, def.id, `Integration connected: ${def.name}`, { detail: check.detail });
    return {
      ok: true,
      detail: check.detail,
      state: 'connected',
      connection: publicConnection(saved),
      created: !existing,
    };
  }

  async function verifyConnection(input: {
    tenantId: string;
    provider: string;
    userId?: string | null;
  }): Promise<VerifyResultPublic> {
    const def = await resolveDefinition(input.tenantId, input.provider);
    if (!def) throw new ValidationError('Unknown integration provider.');
    const row = await repo.getConnection(input.tenantId, input.provider);
    if (!row) return { ok: false, detail: 'Save the connection before verifying it.', state: 'not_connected', connection: null };
    const secrets = openCredentials(row.credentials_encrypted);
    const authType = authTypeFor(def, row);
    const ctx = await buildContext(def, input.tenantId, row.config || {}, secrets, authType);
    const check = await runVerify(def, ctx);
    const currentState = connectionState(row);

    if (check.ok) {
      const updated = await repo.updateConnectionCheck(input.tenantId, def.id, {
        status: 'connected',
        lastError: null,
        authStatus: 'verified',
        tokenExpiresAt: check.tokenExpiresAt ?? row.token_expires_at ?? null,
        metadata: { ...(row.metadata || {}), ...(check.meta || {}), verified_detail: check.detail },
        verified: true,
      });
      await audit(input.tenantId, def.id, input.userId || null, 'user', 'verify', { ok: true, detail: check.detail });
      return { ok: true, detail: check.detail, state: 'connected', connection: publicConnection(updated || row) };
    }

    // Transient/other failure: keep a working connection connected, only record
    // the error. Explicit auth failures move the lifecycle to reauth states.
    let nextStatus: string;
    if (check.status === 'auth_expired' || check.status === 'reauth_required') nextStatus = check.status;
    else if (currentState === 'connected') nextStatus = 'connected';
    else nextStatus = 'error';
    const updated = await repo.updateConnectionCheck(input.tenantId, def.id, {
      status: nextStatus,
      lastError: check.detail,
      authStatus: check.status || 'failed',
      verified: false,
    });
    await audit(input.tenantId, def.id, input.userId || null, 'user', 'verify_failed', { detail: check.detail, status: nextStatus });
    emitLog('warn', input.tenantId, def.id, `Connection verification failed for ${def.name}`, { detail: check.detail });
    return {
      ok: false,
      detail: check.detail,
      state: connectionState(updated || row),
      connection: publicConnection(updated || row),
    };
  }

  async function disconnect(input: { tenantId: string; provider: string; userId?: string | null }): Promise<{ ok: boolean; detail: string }> {
    const done = await repo.disconnectConnection(input.tenantId, input.provider);
    if (!done) return { ok: false, detail: 'Connection not found.' };
    await audit(input.tenantId, input.provider, input.userId || null, 'user', 'disconnect', { credentials_revoked: true });
    emitLog('info', input.tenantId, input.provider, `Integration disconnected: ${input.provider}`, {});
    return { ok: true, detail: 'Disconnected. Stored credentials were revoked and removed.' };
  }

  // ---------- Draft test (never saves) ----------
  // Useful for "Test endpoint" on a custom API and for verifying saved
  // connections without another verify round-trip. Provided values override
  // stored ones; nothing is persisted here.

  async function testDraft(input: { tenantId: string; provider: string; values?: Record<string, any> }): Promise<{
    ok: boolean;
    detail: string;
    meta?: Record<string, any>;
    status?: 'connected' | 'auth_expired' | 'reauth_required';
    tokenExpiresAt?: string | null;
  }> {
    const def = await resolveDefinition(input.tenantId, input.provider);
    if (!def) throw new ValidationError('Unknown integration provider.');
    const existing = await repo.getConnection(input.tenantId, input.provider);
    const incoming = input.values || {};
    const { config, secrets } = mergeConnectionFields(
      def,
      incoming,
      existing?.config || {},
      openCredentials(existing?.credentials_encrypted)
    );
    if (Object.keys(incoming).length > 0) {
      validateRequiredFields(def, config, secrets);
    }
    if (!def.execute && !def.verify) {
      throw new ValidationError(`${def.name} has no verification function.`);
    }
    const authType = authTypeFor(def, existing);
    const ctx = await buildContext(def, input.tenantId, config, secrets, authType);
    const check = await runVerify(def, ctx);
    return {
      ok: Boolean(check.ok),
      detail: String(check.detail || (check.ok ? 'Verified.' : 'Verification failed')),
      meta: check.meta,
      status: check.status,
      tokenExpiresAt: check.tokenExpiresAt || null,
    };
  }

  // ---------- Execution ----------

  async function recordEarly(
    input: ExecuteInput,
    status: ExecuteResult['status'],
    request: Record<string, any>,
    error: string,
    started: number,
    approvalId?: string | null
  ): Promise<ExecuteResult> {
    const id = await repo.insertExecution({
      tenantId: input.tenantId,
      provider: input.provider,
      action: input.action,
      agentId: input.agentId || null,
      userId: input.userId || null,
      runId: input.runId || null,
      approvalId: approvalId || input.approvalId || null,
      status,
      request,
      idempotencyKey: input.idempotencyKey || null,
    });
    await repo.finishExecution(input.tenantId, id, {
      status,
      error,
      latencyMs: Math.max(0, now() - started),
      attempts: 0,
    });
    return { status, executionId: id, error, detail: error, approvalId: approvalId || input.approvalId || null };
  }

  async function maybeRefreshToken(
    def: IntegrationDefinition,
    row: ConnectionRecord,
    secrets: Record<string, any>,
    state: ConnectionState,
    tenantId: string
  ): Promise<{ row: ConnectionRecord; secrets: Record<string, any>; state: ConnectionState }> {
    const authType = authTypeFor(def, row);
    if (state !== 'auth_expired' || authType !== 'oauth2' || !secrets.refresh_token) {
      return { row, secrets, state };
    }
    const refreshed = await refreshOAuthSecrets(secrets, { ...(row.config || {}), ...(def.baseUrl ? { base_url: def.baseUrl } : {}) }, transport);
    if (refreshed.ok) {
      const updated = await repo.updateConnectionCheck(tenantId, def.id, {
        status: 'connected',
        lastError: null,
        authStatus: 'verified',
        tokenExpiresAt: refreshed.expiresAt,
        credentialsEncrypted: sealCredentials(refreshed.secrets),
        verified: true,
      });
      await audit(tenantId, def.id, null, 'system', 'token_refresh', { ok: true });
      return { row: updated || row, secrets: refreshed.secrets, state: 'connected' };
    }
    const updated = await repo.updateConnectionCheck(tenantId, def.id, {
      status: 'auth_expired',
      lastError: refreshed.detail,
      authStatus: 'refresh_failed',
      verified: false,
    });
    await audit(tenantId, def.id, null, 'system', 'token_refresh_failed', { detail: refreshed.detail });
    emitLog('warn', tenantId, def.id, `Token refresh failed for ${def.name}`, { detail: refreshed.detail });
    return { row: updated || row, secrets, state: 'auth_expired' };
  }

  async function execute(input: ExecuteInput): Promise<ExecuteResult> {
    const started = now();
    const tenantId = input.tenantId;
    const def = await resolveDefinition(tenantId, input.provider);
    if (!def) throw new ValidationError('Unknown integration provider.');
    const action = def.actions.find((a) => a.name === input.action || a.toolName === input.action);
    if (!action) throw new ValidationError(`Unknown action: ${input.action}`);
    const validatedArgs = action.validate ? action.validate(input.args ?? {}) : input.args ?? {};
    if (validatedArgs === null || typeof validatedArgs !== 'object' || Array.isArray(validatedArgs)) {
      throw new ValidationError('Action arguments must be a JSON object.');
    }
    const requestForLog = redact({
      action: action.name,
      args: validatedArgs,
      source: input.source || (input.agentId ? 'agent' : input.userId ? 'manual' : 'api'),
    });

    // Level 2: agent action permission (default deny). Never trusted from the model.
    let permission: PermissionRecord | null = null;
    let approvalRequired = false;
    if (input.agentId) {
      permission = await repo.getPermission(tenantId, input.agentId, def.id, action.name);
      const decision = evaluatePermission(permission, action);
      if (!decision.allowed) {
        const denied = await recordEarly(input, 'denied', requestForLog, decision.reason || 'Action not permitted for this agent.', started);
        emitLog('warn', tenantId, def.id, `Denied ${action.name} for agent`, { agent_id: input.agentId, reason: decision.reason });
        return denied;
      }
      approvalRequired = Boolean(decision.approvalRequired);
    }

    // Connection lifecycle.
    let row = await repo.getConnection(tenantId, def.id);
    if (!row) {
      return recordEarly(input, 'denied', requestForLog, `${def.name} is not connected.`, started);
    }
    let state = connectionState(row, now());
    let secrets = openCredentials(row.credentials_encrypted);

    if (state === 'auth_expired') {
      const refreshed = await maybeRefreshToken(def, row, secrets, state, tenantId);
      row = refreshed.row;
      secrets = refreshed.secrets;
      state = refreshed.state;
    }

    if (state !== 'connected') {
      if (state === 'auth_expired' || state === 'reauth_required') {
        // No refresh token or refresh failed: mark for reauthorization.
        const nextStatus = secrets.refresh_token ? 'auth_expired' : 'reauth_required';
        if (row.status !== nextStatus && row.status === 'connected') {
          const updated = await repo.updateConnectionCheck(tenantId, def.id, {
            status: nextStatus,
            lastError: 'The stored credentials have expired.',
            authStatus: nextStatus,
            verified: false,
          });
          if (updated) row = updated;
        }
        const result = await recordEarly(input, 'reauth_required', requestForLog, 'Credentials expired. Reauthorize this integration.', started);
        emitLog('warn', tenantId, def.id, `Reauthorization required for ${def.name}`, {});
        return result;
      }
      const reason =
        state === 'disabled'
          ? `${def.name} is disconnected.`
          : state === 'error'
            ? `${def.name} needs to be reconnected before it can run actions.`
            : state === 'connecting'
              ? `${def.name} is still connecting. Verify it before running actions.`
              : `${def.name} is not connected.`;
      return recordEarly(input, 'denied', requestForLog, reason, started);
    }

    // Idempotency: a completed execution with the same key is returned as-is.
    if (input.idempotencyKey) {
      const existingExec = await repo.findCompletedExecutionByIdempotency(tenantId, def.id, action.name, input.idempotencyKey);
      if (existingExec) {
        return {
          status: 'completed',
          executionId: existingExec.id,
          data: existingExec.response?.data ?? existingExec.response ?? null,
          detail: existingExec.response?.detail || 'Returned the previously completed execution.',
          httpStatus: existingExec.http_status,
          latencyMs: 0,
          attempts: 0,
          cached: true,
        };
      }
    }

    // Level 3: human approval for sensitive / flagged agent actions.
    let approval: ApprovalRecord | null = null;
    if (input.agentId && approvalRequired) {
      if (!input.approvalId) {
        const executionId = await repo.insertExecution({
          tenantId,
          provider: def.id,
          action: action.name,
          agentId: input.agentId,
          userId: input.userId || null,
          runId: input.runId || null,
          status: 'awaiting_approval',
          request: requestForLog,
          idempotencyKey: input.idempotencyKey || null,
        });
        const created = await repo.createApproval({
          tenantId,
          provider: def.id,
          action: action.name,
          agentId: input.agentId,
          executionId,
          requestedBy: input.userId || null,
          args: validatedArgs,
        });
        await repo.finishExecution(tenantId, executionId, {
          status: 'awaiting_approval',
          error: null,
          latencyMs: Math.max(0, now() - started),
          attempts: 0,
        });
        await audit(tenantId, def.id, input.userId || null, 'agent', 'approval_requested', {
          approval_id: created.id,
          action: action.name,
          agent_id: input.agentId,
        });
        emitLog('info', tenantId, def.id, `Approval requested for ${def.name} / ${action.name}`, { approval_id: created.id, agent_id: input.agentId });
        return {
          status: 'awaiting_approval',
          executionId,
          approvalId: created.id,
          detail: 'This action requires human approval. The request was submitted and has not been executed yet.',
        };
      }

      approval = await repo.getApproval(tenantId, input.approvalId);
      const expired = approval ? new Date(approval.expires_at).getTime() <= now() : true;
      const mismatch =
        !approval ||
        approval.provider !== def.id ||
        approval.action !== action.name ||
        (approval.agent_id && approval.agent_id !== input.agentId);
      if (!approval || mismatch) {
        return recordEarly(input, 'denied', requestForLog, 'Approval request is invalid for this action.', started);
      }
      if (approval.status === 'pending') {
        return recordEarly(input, 'denied', requestForLog, 'This action is still waiting for human approval.', started, approval.id);
      }
      if (approval.status !== 'approved') {
        return recordEarly(input, 'denied', requestForLog, `Approval request is ${approval.status}, not approved.`, started, approval.id);
      }
      if (expired) {
        await repo.updateApproval(tenantId, approval.id, { status: 'expired', decided_at: new Date(now()).toISOString() });
        return recordEarly(input, 'denied', requestForLog, 'Approval request has expired.', started, approval.id);
      }
    }

    // Rate limits and circuit breaker (per tenant + provider + action).
    const limits = effectiveLimits(def.limits, action.limits, permission?.limits);
    if (limits.maxPerMinute || limits.maxPerHour || limits.maxPerDay) {
      const nowMs = now();
      const [lastMinute, lastHour, lastDay] = await Promise.all([
        limits.maxPerMinute ? repo.countExecutionsSince(tenantId, def.id, action.name, new Date(nowMs - 60_000).toISOString()) : Promise.resolve(0),
        limits.maxPerHour ? repo.countExecutionsSince(tenantId, def.id, action.name, new Date(nowMs - 3_600_000).toISOString()) : Promise.resolve(0),
        limits.maxPerDay ? repo.countExecutionsSince(tenantId, def.id, action.name, new Date(nowMs - 86_400_000).toISOString()) : Promise.resolve(0),
      ]);
      const rate = checkRateLimit(limits, { lastMinute, lastHour, lastDay });
      if (!rate.allowed) {
        const error = `Rate limit reached for ${def.name} / ${action.name}. Try again in about ${Math.ceil((rate.retryAfterSeconds || 60) / 60)} minute(s).`;
        const result = await recordEarly(input, 'rate_limited', requestForLog, error, started, approval?.id);
        result.retryAfterSeconds = rate.retryAfterSeconds;
        emitLog('warn', tenantId, def.id, `Rate limit hit for ${def.name} / ${action.name}`, { retry_after_seconds: rate.retryAfterSeconds });
        return result;
      }
    }

    const stats = await repo.getFailureStats(tenantId, def.id, new Date(now() - circuit.windowMs).toISOString());
    if (isCircuitOpen(stats, circuit, now())) {
      const error = `${def.name} is temporarily paused after repeated failures. Other integrations are not affected; try again shortly.`;
      const result = await recordEarly(input, 'circuit_open', requestForLog, error, started, approval?.id);
      emitLog('warn', tenantId, def.id, `Circuit open for ${def.name}`, { recent_failures: stats.recentFailures });
      return result;
    }

    if (!def.execute) {
      const error = `${def.name} does not define any executable actions.`;
      const result = await recordEarly(input, 'failed', requestForLog, error, started, approval?.id);
      if (approval) await repo.updateApproval(tenantId, approval.id, { status: 'failed', result: { error } });
      return result;
    }

    const executionId = await repo.insertExecution({
      tenantId,
      provider: def.id,
      action: action.name,
      agentId: input.agentId || null,
      userId: input.userId || null,
      runId: input.runId || null,
      approvalId: approval?.id || null,
      status: 'running',
      request: requestForLog,
      idempotencyKey: input.idempotencyKey || null,
    });

    const authType = authTypeFor(def, row);
    const ctx = await buildContext(def, tenantId, row.config || {}, secrets, authType, limits.timeoutMs, input.idempotencyKey || executionId);
    const maxRetries = Math.min(Math.max(Number(limits.retries) || 0, 0), 5);
    const runStarted = now();
    let attempts = 0;
    let outcome: ActionOutcome | null = null;

    for (let attempt = 1; attempt <= 1 + maxRetries; attempt += 1) {
      attempts = attempt;
      try {
        const res = await def.execute(ctx, action as IntegrationActionSpec, validatedArgs);
        outcome = res && typeof res === 'object' ? res : { ok: true };
        if (outcome.ok !== false) break;
      } catch (err: any) {
        const httpStatus = Number(err?.httpStatus ?? err?.status) || undefined;
        outcome = {
          ok: false,
          detail: safeErrorDetail(err, 'Provider action failed'),
          retryable: Boolean(err?.retryable),
          httpStatus,
        };
        if (err instanceof ValidationError) {
          outcome.retryable = false;
        }
      }
      if (!shouldRetry(outcome, attempt, maxRetries)) break;
      await sleep(backoffMs(attempt, 300, 5000, rand));
    }

    const latencyMs = Math.max(0, now() - runStarted);
    const finalOutcome = outcome || { ok: false, detail: 'Provider action failed' };

    if (finalOutcome.ok !== false) {
      const responseSummary = truncateJson(
        redact({ data: finalOutcome.data ?? null, detail: finalOutcome.detail ?? null }),
        8000
      );
      await repo.finishExecution(tenantId, executionId, {
        status: 'completed',
        response: responseSummary,
        error: null,
        httpStatus: finalOutcome.httpStatus ?? null,
        latencyMs,
        attempts,
      });
      if (approval) {
        await repo.updateApproval(tenantId, approval.id, {
          status: 'executed',
          result: truncateJson(redact({ execution_id: executionId, ok: true, detail: finalOutcome.detail || null }), 4000),
        });
      }
      if (finalOutcome.usage && deps.onUsage) {
        try {
          await deps.onUsage(
            tenantId,
            { ...finalOutcome.usage, provider: finalOutcome.usage.provider || def.id },
            { provider: def.id, agentId: input.agentId || null, executionId }
          );
        } catch {
          // usage ledger failure must not fail the action
        }
      }
      return {
        status: 'completed',
        executionId,
        approvalId: approval?.id || null,
        data: finalOutcome.data ?? null,
        detail: finalOutcome.detail || 'Completed.',
        httpStatus: finalOutcome.httpStatus ?? null,
        latencyMs,
        attempts,
      };
    }

    const detail = safeErrorDetail({ message: finalOutcome.detail || 'Provider action failed' }, 'Provider action failed');
    await repo.finishExecution(tenantId, executionId, {
      status: 'failed',
      response: finalOutcome.data !== undefined ? truncateJson(redact({ data: finalOutcome.data }), 4000) : null,
      error: detail,
      httpStatus: finalOutcome.httpStatus ?? null,
      latencyMs,
      attempts,
    });
    if (approval) {
      await repo.updateApproval(tenantId, approval.id, {
        status: 'failed',
        result: truncateJson(redact({ execution_id: executionId, ok: false, error: detail }), 4000),
      });
    }
    emitLog('warn', tenantId, def.id, `Integration action failed: ${def.name} / ${action.name}`, {
      execution_id: executionId,
      error: detail,
      attempts,
      agent_id: input.agentId || null,
    });
    return {
      status: 'failed',
      executionId,
      approvalId: approval?.id || null,
      error: detail,
      detail,
      data: finalOutcome.data,
      httpStatus: finalOutcome.httpStatus ?? null,
      latencyMs,
      attempts,
    };
  }

  // ---------- Approvals ----------

  async function decideApproval(input: {
    tenantId: string;
    approvalId: string;
    userId: string;
    decision: 'approve' | 'reject';
    note?: string | null;
  }): Promise<{ ok: boolean; httpStatus: number; error?: string; approval?: ApprovalRecord | null; result?: ExecuteResult }> {
    const approval = await repo.getApproval(input.tenantId, input.approvalId);
    if (!approval) return { ok: false, httpStatus: 404, error: 'Approval request not found.' };
    if (approval.status !== 'pending') {
      return { ok: false, httpStatus: 409, error: `Approval request is already ${approval.status}.`, approval };
    }
    if (new Date(approval.expires_at).getTime() <= now()) {
      const expired = await repo.updateApproval(input.tenantId, approval.id, {
        status: 'expired',
        decided_by: input.userId,
        decided_at: new Date(now()).toISOString(),
        note: input.note || 'Expired before a decision was made.',
      });
      return { ok: false, httpStatus: 410, error: 'Approval request has expired.', approval: expired };
    }
    const note = input.note ? String(input.note).trim().slice(0, 500) : null;
    if (input.decision === 'reject') {
      const rejected = await repo.updateApproval(input.tenantId, approval.id, {
        status: 'rejected',
        decided_by: input.userId,
        decided_at: new Date(now()).toISOString(),
        note,
      });
      await audit(input.tenantId, approval.provider, input.userId, 'user', 'approval_rejected', {
        approval_id: approval.id,
        action: approval.action,
        note,
      });
      return { ok: true, httpStatus: 200, approval: rejected };
    }

    const approved = await repo.updateApproval(input.tenantId, approval.id, {
      status: 'approved',
      decided_by: input.userId,
      decided_at: new Date(now()).toISOString(),
      note,
    });
    await audit(input.tenantId, approval.provider, input.userId, 'user', 'approval_approved', {
      approval_id: approval.id,
      action: approval.action,
      agent_id: approval.agent_id,
    });

    const result = await execute({
      tenantId: input.tenantId,
      provider: approval.provider,
      action: approval.action,
      args: approval.args || {},
      agentId: approval.agent_id,
      userId: input.userId,
      approvalId: approval.id,
      source: 'approval',
    });

    let latest = await repo.getApproval(input.tenantId, approval.id);
    // Denied / rate-limited / circuit-open executions do not reach the normal
    // approval completion hook, so close the approval as failed here.
    if (latest && latest.status === 'approved' && result.status !== 'completed') {
      latest = await repo.updateApproval(input.tenantId, approval.id, {
        status: 'failed',
        result: truncateJson(redact({ execution_id: result.executionId, ok: false, error: result.error || result.detail || result.status }), 4000),
      });
    }
    return {
      ok: result.status === 'completed',
      httpStatus: result.status === 'completed' ? 200 : result.status === 'denied' ? 403 : 502,
      error: result.status === 'completed' ? undefined : result.error || result.detail || 'Approved action did not complete.',
      approval: latest || approved,
      result,
    };
  }

  async function listApprovals(tenantId: string, status?: string, limit = 50): Promise<ApprovalRecord[]> {
    await repo.expireApprovals(tenantId).catch(() => 0);
    return repo.listApprovals(tenantId, status, limit);
  }

  async function listExecutions(tenantId: string, opts: { provider?: string; status?: string; limit?: number } = {}): Promise<ExecutionRow[]> {
    return repo.listExecutions(tenantId, opts);
  }

  return {
    connect,
    verifyConnection,
    disconnect,
    execute,
    decideApproval,
    listApprovals,
    listExecutions,
    resolveDefinition,
    testDraft,
    audit,
    repo,
    now,
  };
}

export type IntegrationExecutor = ReturnType<typeof createExecutor>;

export { customProviderId, providerErrorMessage };
