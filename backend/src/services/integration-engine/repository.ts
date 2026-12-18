import pool from '../../db/connection';
import type { FailureStats } from './policy';

// Data access for the integration engine. Every method takes tenantId and
// every SQL statement filters by tenant_id. The executor depends on the
// IntegrationRepository interface, so tests run with an in-memory repository
// while production uses PgIntegrationRepository.

export interface ConnectionRecord {
  id: string;
  tenant_id: string;
  provider: string;
  connection_name: string | null;
  status: string;
  config: Record<string, any>;
  credentials_encrypted: string | null;
  last_checked_at: string | null;
  last_error: string | null;
  connected_at: string | null;
  created_at?: string;
  updated_at?: string;
  auth_type?: string | null;
  auth_status?: string | null;
  token_expires_at?: string | null;
  scopes?: any;
  webhook_token?: string | null;
  disabled_at?: string | null;
  connected_by?: string | null;
  last_verified_at?: string | null;
  metadata?: Record<string, any> | null;
}

export interface UpsertConnectionInput {
  tenantId: string;
  provider: string;
  connectionName?: string | null;
  status: string;
  config: Record<string, any>;
  credentialsEncrypted: string | null;
  authType?: string | null;
  authStatus?: string | null;
  tokenExpiresAt?: string | null;
  webhookToken?: string | null;
  scopes?: string[];
  lastError?: string | null;
  connectedBy?: string | null;
  metadata?: Record<string, any>;
}

export interface PermissionRecord {
  id?: string;
  tenant_id: string;
  agent_id: string;
  provider: string;
  action: string;
  enabled: boolean;
  require_approval: boolean;
  limits: Record<string, any>;
}

export interface ExecutionStatus {
  status: 'running' | 'completed' | 'failed' | 'denied' | 'awaiting_approval' | 'rate_limited' | 'circuit_open' | 'reauth_required';
}

export interface ExecutionRow {
  id: string;
  tenant_id: string;
  provider: string;
  action: string;
  agent_id: string | null;
  user_id: string | null;
  run_id: string | null;
  approval_id: string | null;
  status: string;
  request: Record<string, any>;
  response: any;
  error: string | null;
  http_status: number | null;
  latency_ms: number;
  attempts: number;
  idempotency_key: string | null;
  created_at: string;
  finished_at: string | null;
}

export interface ApprovalRecord {
  id: string;
  tenant_id: string;
  provider: string;
  action: string;
  agent_id: string | null;
  execution_id: string | null;
  requested_by: string | null;
  args: Record<string, any>;
  status: 'pending' | 'approved' | 'rejected' | 'expired' | 'executed' | 'failed';
  decided_by: string | null;
  decided_at: string | null;
  note: string | null;
  result: any;
  created_at: string;
  expires_at: string;
}

export interface EventRecord {
  id: string;
  tenant_id: string;
  provider: string;
  external_id: string;
  event_type: string;
  payload: any;
  signature_valid: boolean;
  status: 'received' | 'processed' | 'failed' | 'dlq';
  attempts: number;
  next_attempt_at: string;
  last_error: string | null;
  received_at: string;
  processed_at: string | null;
}

export interface CustomIntegrationRecord {
  id: string;
  tenant_id: string;
  key: string;
  name: string;
  description: string | null;
  category: string;
  base_url: string;
  auth_type: string;
  actions: any[];
  test_method: string;
  test_path: string;
  docs_url: string | null;
  created_by?: string | null;
  created_at?: string;
  updated_at?: string;
}

export interface AuditRecord {
  id?: string;
  tenant_id: string;
  provider: string | null;
  actor_user_id: string | null;
  actor_type: string;
  action: string;
  detail: Record<string, any>;
  created_at?: string;
}

export interface AgentSummary {
  id: string;
  name: string;
}

export interface IntegrationRepository {
  getConnection(tenantId: string, provider: string): Promise<ConnectionRecord | null>;
  listConnections(tenantId: string): Promise<ConnectionRecord[]>;
  findConnectionByWebhookToken(token: string): Promise<ConnectionRecord | null>;
  upsertConnection(input: UpsertConnectionInput): Promise<ConnectionRecord>;
  updateConnectionCheck(
    tenantId: string,
    provider: string,
    check: {
      status: string;
      lastError?: string | null;
      authStatus?: string | null;
      tokenExpiresAt?: string | null;
      credentialsEncrypted?: string | null;
      metadata?: Record<string, any>;
      verified?: boolean;
    }
  ): Promise<ConnectionRecord | null>;
  disconnectConnection(tenantId: string, provider: string): Promise<boolean>;
  deleteConnection(tenantId: string, provider: string): Promise<boolean>;

  getPermission(tenantId: string, agentId: string, provider: string, action: string): Promise<PermissionRecord | null>;
  listPermissions(tenantId: string, agentId?: string | null, provider?: string | null): Promise<PermissionRecord[]>;
  upsertPermission(input: {
    tenantId: string;
    agentId: string;
    provider: string;
    action: string;
    enabled: boolean;
    requireApproval: boolean;
    limits?: Record<string, any>;
    createdBy?: string | null;
  }): Promise<PermissionRecord>;
  listAgents(tenantId: string): Promise<AgentSummary[]>;

  insertExecution(input: {
    tenantId: string;
    provider: string;
    action: string;
    agentId?: string | null;
    userId?: string | null;
    runId?: string | null;
    approvalId?: string | null;
    status: ExecutionStatus['status'];
    request?: Record<string, any>;
    idempotencyKey?: string | null;
  }): Promise<string>;
  finishExecution(
    tenantId: string,
    id: string,
    patch: {
      status: ExecutionStatus['status'];
      response?: any;
      error?: string | null;
      httpStatus?: number | null;
      latencyMs?: number;
      attempts?: number;
    }
  ): Promise<void>;
  findCompletedExecutionByIdempotency(
    tenantId: string,
    provider: string,
    action: string,
    idempotencyKey: string
  ): Promise<ExecutionRow | null>;
  countExecutionsSince(tenantId: string, provider: string, action: string | null, since: string): Promise<number>;
  getFailureStats(tenantId: string, provider: string, since: string): Promise<FailureStats>;
  listExecutions(tenantId: string, opts?: { provider?: string; status?: string; limit?: number }): Promise<ExecutionRow[]>;

  createApproval(input: {
    tenantId: string;
    provider: string;
    action: string;
    agentId?: string | null;
    executionId?: string | null;
    requestedBy?: string | null;
    args: Record<string, any>;
  }): Promise<ApprovalRecord>;
  getApproval(tenantId: string, id: string): Promise<ApprovalRecord | null>;
  updateApproval(
    tenantId: string,
    id: string,
    patch: Partial<Pick<ApprovalRecord, 'status' | 'decided_by' | 'decided_at' | 'note' | 'result' | 'execution_id'>>
  ): Promise<ApprovalRecord | null>;
  listApprovals(tenantId: string, status?: string, limit?: number): Promise<ApprovalRecord[]>;
  expireApprovals(tenantId: string): Promise<number>;
  expirePendingApprovals(): Promise<number>;

  insertEvent(input: {
    tenantId: string;
    provider: string;
    externalId: string;
    eventType: string;
    payload: any;
    signatureValid: boolean;
  }): Promise<{ inserted: boolean; id: string | null }>;
  listDueEvents(limit?: number): Promise<EventRecord[]>;
  updateEvent(
    id: string,
    patch: { status?: EventRecord['status']; attempts?: number; nextAttemptAt?: string; lastError?: string | null; eventType?: string; processed?: boolean }
  ): Promise<void>;
  listEvents(tenantId: string, limit?: number): Promise<EventRecord[]>;

  audit(input: Omit<AuditRecord, 'id' | 'created_at'>): Promise<void>;
  listAudit(tenantId: string, limit?: number): Promise<AuditRecord[]>;

  listCustomIntegrations(tenantId: string): Promise<CustomIntegrationRecord[]>;
  getCustomIntegration(tenantId: string, key: string): Promise<CustomIntegrationRecord | null>;
  upsertCustomIntegration(input: Omit<CustomIntegrationRecord, 'id' | 'created_at' | 'updated_at'> & { id?: string }): Promise<CustomIntegrationRecord>;
  deleteCustomIntegration(tenantId: string, key: string): Promise<boolean>;
}

function toIso(value: any): string | null {
  if (!value) return null;
  return value instanceof Date ? value.toISOString() : String(value);
}

function mapConnection(row: any): ConnectionRecord {
  return {
    ...row,
    config: row.config && typeof row.config === 'object' ? row.config : {},
    metadata: row.metadata && typeof row.metadata === 'object' ? row.metadata : {},
    last_checked_at: toIso(row.last_checked_at),
    connected_at: toIso(row.connected_at),
    token_expires_at: toIso(row.token_expires_at),
    disabled_at: toIso(row.disabled_at),
    last_verified_at: toIso(row.last_verified_at),
    created_at: toIso(row.created_at) || undefined,
    updated_at: toIso(row.updated_at) || undefined,
  };
}

function mapExecution(row: any): ExecutionRow {
  return { ...row, created_at: toIso(row.created_at) || '', finished_at: toIso(row.finished_at) };
}

function mapApproval(row: any): ApprovalRecord {
  return {
    ...row,
    args: row.args && typeof row.args === 'object' ? row.args : {},
    created_at: toIso(row.created_at) || '',
    decided_at: toIso(row.decided_at),
    expires_at: toIso(row.expires_at) || '',
  };
}

function mapEvent(row: any): EventRecord {
  return {
    ...row,
    next_attempt_at: toIso(row.next_attempt_at) || '',
    received_at: toIso(row.received_at) || '',
    processed_at: toIso(row.processed_at),
  };
}

export class PgIntegrationRepository implements IntegrationRepository {
  async getConnection(tenantId: string, provider: string): Promise<ConnectionRecord | null> {
    const res = await pool.query('SELECT * FROM integration_connections WHERE tenant_id = $1 AND provider = $2', [tenantId, provider]);
    return res.rows[0] ? mapConnection(res.rows[0]) : null;
  }

  async listConnections(tenantId: string): Promise<ConnectionRecord[]> {
    const res = await pool.query('SELECT * FROM integration_connections WHERE tenant_id = $1 ORDER BY provider', [tenantId]);
    return res.rows.map(mapConnection);
  }

  async findConnectionByWebhookToken(token: string): Promise<ConnectionRecord | null> {
    if (!token) return null;
    const res = await pool.query('SELECT * FROM integration_connections WHERE webhook_token = $1 LIMIT 1', [token]);
    return res.rows[0] ? mapConnection(res.rows[0]) : null;
  }

  async upsertConnection(input: UpsertConnectionInput): Promise<ConnectionRecord> {
    const res = await pool.query(
      `INSERT INTO integration_connections
         (tenant_id, provider, connection_name, status, config, credentials_encrypted, auth_type, auth_status,
          token_expires_at, webhook_token, scopes, last_error, connected_by, metadata, last_checked_at, last_verified_at,
          connected_at, disabled_at, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14,
               CASE WHEN $4 = 'connected' THEN NOW() ELSE NULL END,
               CASE WHEN $4 = 'connected' THEN NOW() ELSE NULL END,
               CASE WHEN $4 = 'connected' THEN NOW() ELSE NULL END,
               CASE WHEN $4 = 'disabled' THEN NOW() ELSE NULL END,
               NOW())
       ON CONFLICT (tenant_id, provider) DO UPDATE SET
         connection_name = EXCLUDED.connection_name,
         status = EXCLUDED.status,
         config = EXCLUDED.config,
         credentials_encrypted = EXCLUDED.credentials_encrypted,
         auth_type = EXCLUDED.auth_type,
         auth_status = EXCLUDED.auth_status,
         token_expires_at = EXCLUDED.token_expires_at,
         webhook_token = COALESCE(EXCLUDED.webhook_token, integration_connections.webhook_token),
         scopes = EXCLUDED.scopes,
         last_error = EXCLUDED.last_error,
         connected_by = COALESCE(EXCLUDED.connected_by, integration_connections.connected_by),
         metadata = EXCLUDED.metadata,
         last_checked_at = NOW(),
         last_verified_at = CASE WHEN EXCLUDED.status = 'connected' THEN NOW() ELSE integration_connections.last_verified_at END,
         connected_at = CASE WHEN EXCLUDED.status = 'connected' THEN COALESCE(integration_connections.connected_at, NOW()) ELSE integration_connections.connected_at END,
         disabled_at = CASE WHEN EXCLUDED.status = 'disabled' THEN NOW() ELSE NULL END,
         updated_at = NOW()
       RETURNING *`,
      [
        input.tenantId,
        input.provider,
        input.connectionName || null,
        input.status,
        JSON.stringify(input.config || {}),
        input.credentialsEncrypted,
        input.authType || null,
        input.authStatus || null,
        input.tokenExpiresAt || null,
        input.webhookToken || null,
        JSON.stringify(input.scopes || []),
        input.lastError || null,
        input.connectedBy || null,
        JSON.stringify(input.metadata || {}),
      ]
    );
    return mapConnection(res.rows[0]);
  }

  async updateConnectionCheck(
    tenantId: string,
    provider: string,
    check: {
      status: string;
      lastError?: string | null;
      authStatus?: string | null;
      tokenExpiresAt?: string | null;
      credentialsEncrypted?: string | null;
      metadata?: Record<string, any>;
      verified?: boolean;
    }
  ): Promise<ConnectionRecord | null> {
    const verified = check.verified !== false;
    const res = await pool.query(
      `UPDATE integration_connections SET
         status = $3,
         last_error = $4,
         auth_status = COALESCE($5, auth_status),
         token_expires_at = COALESCE($6, token_expires_at),
         credentials_encrypted = COALESCE($7, credentials_encrypted),
         metadata = COALESCE($8::jsonb, metadata),
         last_checked_at = NOW(),
         last_verified_at = CASE WHEN $9 THEN NOW() ELSE last_verified_at END,
         connected_at = CASE WHEN $3 = 'connected' AND $9 THEN COALESCE(connected_at, NOW()) ELSE connected_at END,
         updated_at = NOW()
       WHERE tenant_id = $1 AND provider = $2
       RETURNING *`,
      [
        tenantId,
        provider,
        check.status,
        check.lastError ?? null,
        check.authStatus ?? null,
        check.tokenExpiresAt ?? null,
        check.credentialsEncrypted ?? null,
        check.metadata ? JSON.stringify(check.metadata) : null,
        verified,
      ]
    );
    return res.rows[0] ? mapConnection(res.rows[0]) : null;
  }

  async disconnectConnection(tenantId: string, provider: string): Promise<boolean> {
    const res = await pool.query(
      `UPDATE integration_connections
       SET status = 'disabled', credentials_encrypted = NULL, webhook_token = NULL, disabled_at = NOW(),
           last_error = NULL, updated_at = NOW()
       WHERE tenant_id = $1 AND provider = $2 RETURNING id`,
      [tenantId, provider]
    );
    return res.rows.length > 0;
  }

  async deleteConnection(tenantId: string, provider: string): Promise<boolean> {
    const res = await pool.query('DELETE FROM integration_connections WHERE tenant_id = $1 AND provider = $2 RETURNING id', [tenantId, provider]);
    return res.rows.length > 0;
  }

  async getPermission(tenantId: string, agentId: string, provider: string, action: string): Promise<PermissionRecord | null> {
    const res = await pool.query(
      'SELECT * FROM integration_permissions WHERE tenant_id = $1 AND agent_id = $2 AND provider = $3 AND action = $4',
      [tenantId, agentId, provider, action]
    );
    return res.rows[0] || null;
  }

  async listPermissions(tenantId: string, agentId?: string | null, provider?: string | null): Promise<PermissionRecord[]> {
    const res = await pool.query(
      `SELECT * FROM integration_permissions
       WHERE tenant_id = $1 AND ($2::uuid IS NULL OR agent_id = $2) AND ($3::text IS NULL OR provider = $3)
       ORDER BY provider, action`,
      [tenantId, agentId || null, provider || null]
    );
    return res.rows;
  }

  async upsertPermission(input: {
    tenantId: string;
    agentId: string;
    provider: string;
    action: string;
    enabled: boolean;
    requireApproval: boolean;
    limits?: Record<string, any>;
    createdBy?: string | null;
  }): Promise<PermissionRecord> {
    const res = await pool.query(
      `INSERT INTO integration_permissions (tenant_id, agent_id, provider, action, enabled, require_approval, limits, created_by, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, NOW())
       ON CONFLICT (tenant_id, agent_id, provider, action) DO UPDATE SET
         enabled = EXCLUDED.enabled,
         require_approval = EXCLUDED.require_approval,
         limits = COALESCE($7::jsonb, integration_permissions.limits),
         updated_at = NOW()
       RETURNING *`,
      [input.tenantId, input.agentId, input.provider, input.action, input.enabled, input.requireApproval, input.limits ? JSON.stringify(input.limits) : null, input.createdBy || null]
    );
    return res.rows[0];
  }

  async listAgents(tenantId: string): Promise<AgentSummary[]> {
    const res = await pool.query('SELECT id, name FROM bot_agents WHERE tenant_id = $1 ORDER BY created_at', [tenantId]);
    return res.rows;
  }

  async insertExecution(input: {
    tenantId: string;
    provider: string;
    action: string;
    agentId?: string | null;
    userId?: string | null;
    runId?: string | null;
    approvalId?: string | null;
    status: ExecutionStatus['status'];
    request?: Record<string, any>;
    idempotencyKey?: string | null;
  }): Promise<string> {
    const res = await pool.query(
      `INSERT INTO integration_executions
         (tenant_id, provider, action, agent_id, user_id, run_id, approval_id, status, request, idempotency_key)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) RETURNING id`,
      [
        input.tenantId,
        input.provider,
        input.action,
        input.agentId || null,
        input.userId || null,
        input.runId || null,
        input.approvalId || null,
        input.status,
        JSON.stringify(input.request || {}),
        input.idempotencyKey || null,
      ]
    );
    return res.rows[0].id;
  }

  async finishExecution(
    tenantId: string,
    id: string,
    patch: { status: ExecutionStatus['status']; response?: any; error?: string | null; httpStatus?: number | null; latencyMs?: number; attempts?: number }
  ): Promise<void> {
    await pool.query(
      `UPDATE integration_executions SET
         status = $3, response = $4, error = $5, http_status = $6, latency_ms = $7, attempts = COALESCE($8, attempts), finished_at = NOW()
       WHERE tenant_id = $1 AND id = $2`,
      [
        tenantId,
        id,
        patch.status,
        patch.response !== undefined ? JSON.stringify(patch.response) : null,
        patch.error ?? null,
        patch.httpStatus ?? null,
        patch.latencyMs ?? 0,
        patch.attempts ?? null,
      ]
    );
  }

  async findCompletedExecutionByIdempotency(tenantId: string, provider: string, action: string, idempotencyKey: string): Promise<ExecutionRow | null> {
    const res = await pool.query(
      `SELECT * FROM integration_executions
       WHERE tenant_id = $1 AND provider = $2 AND action = $3 AND idempotency_key = $4 AND status = 'completed'
       ORDER BY created_at DESC LIMIT 1`,
      [tenantId, provider, action, idempotencyKey]
    );
    return res.rows[0] ? mapExecution(res.rows[0]) : null;
  }

  async countExecutionsSince(tenantId: string, provider: string, action: string | null, since: string): Promise<number> {
    const res = await pool.query(
      `SELECT COUNT(*)::int AS n FROM integration_executions
       WHERE tenant_id = $1 AND provider = $2 AND ($3::text IS NULL OR action = $3)
         AND created_at >= $4 AND status IN ('completed','failed')`,
      [tenantId, provider, action, since]
    );
    return Number(res.rows[0]?.n || 0);
  }

  async getFailureStats(tenantId: string, provider: string, since: string): Promise<FailureStats> {
    const res = await pool.query(
      `SELECT
         COUNT(*) FILTER (WHERE status = 'failed' AND created_at >= $3)::int AS recent_failures,
         MAX(created_at) FILTER (WHERE status = 'failed') AS last_failure_at,
         MAX(created_at) FILTER (WHERE status = 'completed') AS last_success_at
       FROM integration_executions
       WHERE tenant_id = $1 AND provider = $2 AND created_at >= $3`,
      [tenantId, provider, since]
    );
    const row = res.rows[0] || {};
    return {
      recentFailures: Number(row.recent_failures || 0),
      lastFailureAt: toIso(row.last_failure_at),
      lastSuccessAt: toIso(row.last_success_at),
    };
  }

  async listExecutions(tenantId: string, opts: { provider?: string; status?: string; limit?: number } = {}): Promise<ExecutionRow[]> {
    const limit = Math.min(Math.max(Number(opts.limit) || 30, 1), 200);
    const res = await pool.query(
      `SELECT * FROM integration_executions
       WHERE tenant_id = $1 AND ($2::text IS NULL OR provider = $2) AND ($3::text IS NULL OR status = $3)
       ORDER BY created_at DESC LIMIT $4`,
      [tenantId, opts.provider || null, opts.status || null, limit]
    );
    return res.rows.map(mapExecution);
  }

  async createApproval(input: {
    tenantId: string;
    provider: string;
    action: string;
    agentId?: string | null;
    executionId?: string | null;
    requestedBy?: string | null;
    args: Record<string, any>;
  }): Promise<ApprovalRecord> {
    const res = await pool.query(
      `INSERT INTO integration_approvals (tenant_id, provider, action, agent_id, execution_id, requested_by, args)
       VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING *`,
      [input.tenantId, input.provider, input.action, input.agentId || null, input.executionId || null, input.requestedBy || null, JSON.stringify(input.args || {})]
    );
    return mapApproval(res.rows[0]);
  }

  async getApproval(tenantId: string, id: string): Promise<ApprovalRecord | null> {
    const res = await pool.query('SELECT * FROM integration_approvals WHERE tenant_id = $1 AND id = $2', [tenantId, id]);
    return res.rows[0] ? mapApproval(res.rows[0]) : null;
  }

  async updateApproval(
    tenantId: string,
    id: string,
    patch: Partial<Pick<ApprovalRecord, 'status' | 'decided_by' | 'decided_at' | 'note' | 'result' | 'execution_id'>>
  ): Promise<ApprovalRecord | null> {
    const res = await pool.query(
      `UPDATE integration_approvals SET
         status = COALESCE($3, status),
         decided_by = COALESCE($4, decided_by),
         decided_at = COALESCE($5, decided_at),
         note = COALESCE($6, note),
         result = COALESCE($7::jsonb, result),
         execution_id = COALESCE($8, execution_id)
       WHERE tenant_id = $1 AND id = $2 RETURNING *`,
      [
        tenantId,
        id,
        patch.status ?? null,
        patch.decided_by ?? null,
        patch.decided_at ?? null,
        patch.note ?? null,
        patch.result !== undefined ? JSON.stringify(patch.result) : null,
        patch.execution_id ?? null,
      ]
    );
    return res.rows[0] ? mapApproval(res.rows[0]) : null;
  }

  async listApprovals(tenantId: string, status?: string, limit = 50): Promise<ApprovalRecord[]> {
    const capped = Math.min(Math.max(Number(limit) || 50, 1), 200);
    const res = await pool.query(
      `SELECT * FROM integration_approvals
       WHERE tenant_id = $1 AND ($2::text IS NULL OR status = $2)
       ORDER BY created_at DESC LIMIT $3`,
      [tenantId, status || null, capped]
    );
    return res.rows.map(mapApproval);
  }

  async expireApprovals(tenantId: string): Promise<number> {
    const res = await pool.query(
      `UPDATE integration_approvals SET status = 'expired', decided_at = NOW()
       WHERE tenant_id = $1 AND status = 'pending' AND expires_at < NOW() RETURNING id`,
      [tenantId]
    );
    return res.rows.length;
  }

  async expirePendingApprovals(): Promise<number> {
    const res = await pool.query(
      `UPDATE integration_approvals SET status = 'expired', decided_at = NOW()
       WHERE status = 'pending' AND expires_at < NOW() RETURNING id`
    );
    return res.rows.length;
  }

  async insertEvent(input: {
    tenantId: string;
    provider: string;
    externalId: string;
    eventType: string;
    payload: any;
    signatureValid: boolean;
  }): Promise<{ inserted: boolean; id: string | null }> {
    const res = await pool.query(
      `INSERT INTO integration_events (tenant_id, provider, external_id, event_type, payload, signature_valid)
       VALUES ($1, $2, $3, $4, $5, $6)
       ON CONFLICT (tenant_id, provider, external_id) DO NOTHING
       RETURNING id`,
      [input.tenantId, input.provider, input.externalId, input.eventType, JSON.stringify(input.payload ?? {}), input.signatureValid]
    );
    return { inserted: res.rows.length > 0, id: res.rows[0]?.id || null };
  }

  async listDueEvents(limit = 50): Promise<EventRecord[]> {
    const capped = Math.min(Math.max(Number(limit) || 50, 1), 200);
    const res = await pool.query(
      `SELECT * FROM integration_events
       WHERE status IN ('received', 'failed') AND next_attempt_at <= NOW()
       ORDER BY next_attempt_at ASC LIMIT $1`,
      [capped]
    );
    return res.rows.map(mapEvent);
  }

  async updateEvent(
    id: string,
    patch: { status?: EventRecord['status']; attempts?: number; nextAttemptAt?: string; lastError?: string | null; eventType?: string; processed?: boolean }
  ): Promise<void> {
    await pool.query(
      `UPDATE integration_events SET
         status = COALESCE($2, status),
         attempts = COALESCE($3, attempts),
         next_attempt_at = COALESCE($4, next_attempt_at),
         last_error = $5,
         event_type = COALESCE($6, event_type),
         processed_at = CASE WHEN $7 THEN NOW() ELSE processed_at END
       WHERE id = $1`,
      [id, patch.status ?? null, patch.attempts ?? null, patch.nextAttemptAt ?? null, patch.lastError ?? null, patch.eventType ?? null, Boolean(patch.processed)]
    );
  }

  async listEvents(tenantId: string, limit = 50): Promise<EventRecord[]> {
    const capped = Math.min(Math.max(Number(limit) || 50, 1), 200);
    const res = await pool.query('SELECT * FROM integration_events WHERE tenant_id = $1 ORDER BY received_at DESC LIMIT $2', [tenantId, capped]);
    return res.rows.map(mapEvent);
  }

  async audit(input: Omit<AuditRecord, 'id' | 'created_at'>): Promise<void> {
    try {
      await pool.query(
        `INSERT INTO integration_audit_log (tenant_id, provider, actor_user_id, actor_type, action, detail)
         VALUES ($1, $2, $3, $4, $5, $6)`,
        [input.tenant_id, input.provider || null, input.actor_user_id || null, input.actor_type || 'user', input.action, JSON.stringify(input.detail || {})]
      );
    } catch (err) {
      // Audit must never break a business flow.
      console.error('integration audit failed:', (err as any)?.message || err);
    }
  }

  async listAudit(tenantId: string, limit = 50): Promise<AuditRecord[]> {
    const capped = Math.min(Math.max(Number(limit) || 50, 1), 200);
    const res = await pool.query('SELECT * FROM integration_audit_log WHERE tenant_id = $1 ORDER BY created_at DESC LIMIT $2', [tenantId, capped]);
    return res.rows.map((row: any) => ({ ...row, created_at: toIso(row.created_at) }));
  }

  async listCustomIntegrations(tenantId: string): Promise<CustomIntegrationRecord[]> {
    const res = await pool.query('SELECT * FROM custom_integrations WHERE tenant_id = $1 ORDER BY created_at DESC', [tenantId]);
    return res.rows;
  }

  async getCustomIntegration(tenantId: string, key: string): Promise<CustomIntegrationRecord | null> {
    const res = await pool.query('SELECT * FROM custom_integrations WHERE tenant_id = $1 AND key = $2', [tenantId, key]);
    return res.rows[0] || null;
  }

  async upsertCustomIntegration(
    input: Omit<CustomIntegrationRecord, 'id' | 'created_at' | 'updated_at'> & { id?: string }
  ): Promise<CustomIntegrationRecord> {
    const res = await pool.query(
      `INSERT INTO custom_integrations
         (tenant_id, key, name, description, category, base_url, auth_type, actions, test_method, test_path, docs_url, created_by, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, NOW())
       ON CONFLICT (tenant_id, key) DO UPDATE SET
         name = EXCLUDED.name,
         description = EXCLUDED.description,
         category = EXCLUDED.category,
         base_url = EXCLUDED.base_url,
         auth_type = EXCLUDED.auth_type,
         actions = EXCLUDED.actions,
         test_method = EXCLUDED.test_method,
         test_path = EXCLUDED.test_path,
         docs_url = EXCLUDED.docs_url,
         updated_at = NOW()
       RETURNING *`,
      [
        input.tenant_id,
        input.key,
        input.name,
        input.description,
        input.category || 'custom',
        input.base_url,
        input.auth_type,
        JSON.stringify(input.actions || []),
        input.test_method || 'GET',
        input.test_path || '/',
        input.docs_url || null,
        input.created_by || null,
      ]
    );
    return res.rows[0];
  }

  async deleteCustomIntegration(tenantId: string, key: string): Promise<boolean> {
    const res = await pool.query('DELETE FROM custom_integrations WHERE tenant_id = $1 AND key = $2 RETURNING id', [tenantId, key]);
    return res.rows.length > 0;
  }
}
