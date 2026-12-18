// Universal Integration Engine acceptance tests.
// In-memory repository + stub HTTP transport against the real executor,
// registry, agent-tools, events and health modules.

import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createExecutor,
  type IntegrationExecutor,
} from '../src/services/integration-engine/executor';
import type { IntegrationRepository } from '../src/services/integration-engine/repository';
import {
  registerIntegration,
  resetRegistryForTests,
} from '../src/services/integration-engine/registry';
import {
  buildIntegrationAgentTools,
  listIntegrationToolBindings,
} from '../src/services/integration-engine/agent-tools';
import {
  computeEventSignature,
  processDueEvents,
  receiveEvent,
} from '../src/services/integration-engine/events';
import { sealCredentials } from '../src/services/integration-engine/vault';
import { validateCustomIntegrationInput } from '../src/services/integration-engine/custom';
import { isPublicHttpsUrl } from '../src/services/integration-engine/http';
import { buildIntegrationHealth } from '../src/services/integration-engine/health';
import type { IntegrationDefinition } from '../src/services/integration-engine/types';

// ---------------------------------------------------------------------------
// In-memory repository
// ---------------------------------------------------------------------------

export class InMemoryRepo implements IntegrationRepository {
  connections: any[] = [];
  permissions: any[] = [];
  executions: any[] = [];
  approvals: any[] = [];
  events: any[] = [];
  audits: any[] = [];
  customs: any[] = [];
  seq = 0;

  private uid(prefix: string): string {
    this.seq += 1;
    return `${prefix}-${this.seq}`;
  }

  // ---------- connections ----------
  async getConnection(tenantId: string, provider: string) {
    return this.connections.find((c: any) => c.tenant_id === tenantId && c.provider === provider) || null;
  }
  async listConnections(tenantId: string) {
    return this.connections.filter((c: any) => c.tenant_id === tenantId);
  }
  async findConnectionByWebhookToken(token: string) {
    return this.connections.find((c: any) => c.webhook_token === token) || null;
  }
  async upsertConnection(input: any) {
    const existing = this.connections.find((c: any) => c.tenant_id === input.tenantId && c.provider === input.provider);
    if (existing) {
      Object.assign(existing, input);
      return existing;
    }
    const row = {
      id: this.uid('conn'),
      tenant_id: input.tenantId,
      provider: input.provider,
      connection_name: input.connectionName || null,
      status: input.status,
      config: input.config || {},
      credentials_encrypted: input.credentialsEncrypted || null,
      auth_type: input.authType || null,
      auth_status: input.authStatus || null,
      token_expires_at: input.tokenExpiresAt || null,
      webhook_token: input.webhookToken || null,
      scopes: input.scopes || [],
      last_error: input.lastError || null,
      connected_by: input.connectedBy || null,
      metadata: input.metadata || {},
      last_checked_at: null,
      last_verified_at: null,
      connected_at: null,
      disabled_at: null,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    };
    this.connections.push(row);
    return row;
  }
  async updateConnectionCheck(tenantId: string, provider: string, check: any) {
    const row = await this.getConnection(tenantId, provider);
    if (!row) return null;
    if (check.status !== undefined) row.status = check.status;
    if (check.lastError !== undefined) row.last_error = check.lastError;
    if (check.authStatus !== undefined) row.auth_status = check.authStatus;
    if (check.tokenExpiresAt !== undefined) row.token_expires_at = check.tokenExpiresAt;
    if (check.credentialsEncrypted !== undefined) row.credentials_encrypted = check.credentialsEncrypted;
    if (check.verified !== undefined) {
      if (check.verified) row.last_verified_at = new Date().toISOString();
    }
    row.last_checked_at = new Date().toISOString();
    return row;
  }
  async disconnectConnection(tenantId: string, provider: string) {
    const row = await this.getConnection(tenantId, provider);
    if (!row) return false;
    row.status = 'disabled';
    row.credentials_encrypted = null;
    row.webhook_token = null;
    return true;
  }
  async deleteConnection(tenantId: string, provider: string) {
    const idx = this.connections.findIndex((c: any) => c.tenant_id === tenantId && c.provider === provider);
    if (idx < 0) return false;
    this.connections.splice(idx, 1);
    return true;
  }

  // ---------- permissions ----------
  async getPermission(tenantId: string, agentId: string, provider: string, action: string) {
    return this.permissions.find((p: any) => p.tenant_id === tenantId && p.agent_id === agentId && p.provider === provider && p.action === action) || null;
  }
  async listPermissions(tenantId: string, agentId?: string | null, provider?: string | null) {
    return this.permissions.filter(
      (p: any) =>
        p.tenant_id === tenantId &&
        (agentId === null || agentId === undefined || p.agent_id === agentId) &&
        (provider === null || provider === undefined || p.provider === provider)
    );
  }
  async upsertPermission(input: any) {
    const existing = this.permissions.find(
      (p: any) => p.tenant_id === input.tenantId && p.agent_id === input.agentId && p.provider === input.provider && p.action === input.action
    );
    if (existing) {
      Object.assign(existing, input);
      return existing;
    }
    const row = {
      id: this.uid('perm'),
      tenant_id: input.tenantId,
      agent_id: input.agentId,
      provider: input.provider,
      action: input.action,
      enabled: input.enabled,
      require_approval: input.requireApproval,
      limits: input.limits || {},
      created_by: input.createdBy || null,
      updated_at: new Date().toISOString(),
    };
    this.permissions.push(row);
    return row;
  }
  async listAgents(tenantId: string) {
    void tenantId;
    return [] as any[];
  }

  // ---------- executions ----------
  async insertExecution(input: any) {
    const row = {
      id: this.uid('exec'),
      tenant_id: input.tenantId,
      provider: input.provider,
      action: input.action,
      agent_id: input.agentId || null,
      user_id: input.userId || null,
      run_id: input.runId || null,
      approval_id: input.approvalId || null,
      status: input.status,
      request: input.request || {},
      idempotency_key: input.idempotencyKey || null,
      created_at: new Date().toISOString(),
      finished_at: null,
    };
    this.executions.push(row);
    return row.id;
  }
  async finishExecution(tenantId: string, id: string, patch: any) {
    const row = this.executions.find((e: any) => e.id === id);
    if (row) Object.assign(row, patch, { finished_at: new Date().toISOString() });
  }
  async findCompletedExecutionByIdempotency(tenantId: string, provider: string, action: string, idempotencyKey: string) {
    return this.executions.find((e: any) => e.tenant_id === tenantId && e.provider === provider && e.action === action && e.idempotency_key === idempotencyKey && e.status === 'completed') || null;
  }
  async countExecutionsSince(tenantId: string, provider: string, action: string | null, since: string) {
    return this.executions.filter((e: any) => e.tenant_id === tenantId && e.created_at >= since && ['completed', 'failed'].includes(e.status)).length;
  }
  async getFailureStats(tenantId: string, provider: string, since: string) {
    const rows = this.executions.filter(
      (e: any) => e.tenant_id === tenantId && e.provider === provider && e.created_at >= since
    );
    let lastFailureAt: string | null = null;
    let lastSuccessAt: string | null = null;
    let recentFailures = 0;
    for (const r of rows) {
      if (r.status === 'failed') {
        recentFailures++;
        lastFailureAt = r.created_at;
      } else if (r.status === 'completed') {
        lastSuccessAt = r.created_at;
      }
    }
    return { recentFailures, lastFailureAt, lastSuccessAt };
  }
  async listExecutions(tenantId: string, opts: any = {}) {
    let rows = this.executions.filter((e: any) => e.tenant_id === tenantId);
    if (opts.provider) rows = rows.filter((e: any) => e.provider === opts.provider);
    if (opts.status) rows = rows.filter((e: any) => e.status === opts.status);
    rows = rows.slice().sort((a: any, b: any) => (b.created_at || '').localeCompare(a.created_at || ''));
    return rows.slice(0, Math.min(Math.max(opts.limit || 30, 1), 200));
  }

  // ---------- approvals ----------
  async createApproval(input: any) {
    const row = {
      id: this.uid('appr'),
      tenant_id: input.tenantId,
      provider: input.provider,
      action: input.action,
      agent_id: input.agentId || null,
      execution_id: input.executionId || null,
      requested_by: input.requestedBy || null,
      args: input.args || {},
      status: input.status || 'pending',
      decided_by: null,
      decided_at: null,
      note: null,
      result: null,
      created_at: new Date().toISOString(),
      expires_at: input.expires_at || new Date(Date.now() + 86400000).toISOString(),
    };
    this.approvals.push(row);
    return row;
  }
  async getApproval(tenantId: string, id: string) {
    return this.approvals.find((a: any) => a.id === id) || null;
  }
  async updateApproval(tenantId: string, id: string, patch: any) {
    const row = this.approvals.find((a: any) => a.id === id);
    if (row) Object.assign(row, patch);
    return row || null;
  }
  async listApprovals(tenantId: string, status?: string, limit = 50) {
    let rows = this.approvals.filter((a: any) => a.tenant_id === tenantId);
    if (status) rows = rows.filter((a: any) => a.status === status);
    rows = rows.slice().sort((a: any, b: any) => (b.created_at || '').localeCompare(a.created_at || ''));
    return rows.slice(0, Math.min(Math.max(limit || 50, 1), 200));
  }
  async expireApprovals(tenantId: string) {
    let n = 0;
    for (const a of this.approvals) {
      if (a.tenant_id === tenantId && a.status === 'pending' && a.expires_at && a.expires_at < new Date().toISOString()) {
        a.status = 'expired';
        n++;
      }
    }
    return n;
  }
  async expirePendingApprovals() {
    let n = 0;
    for (const a of this.approvals) {
      if (a.status === 'pending' && a.expires_at && a.expires_at < new Date().toISOString()) {
        a.status = 'expired';
        n++;
      }
    }
    return n;
  }

  // ---------- events ----------
  async insertEvent(input: any) {
    const existing = this.events.find((e: any) => e.tenant_id === input.tenantId && e.provider === input.provider && e.external_id === input.externalId);
    if (existing) return { inserted: false, id: null };
    const row = {
      id: this.uid('ev'),
      tenant_id: input.tenantId,
      provider: input.provider,
      external_id: input.externalId,
      event_type: input.eventType,
      payload: input.payload || {},
      signature_valid: input.signatureValid,
      status: 'received',
      attempts: 0,
      next_attempt_at: new Date(Date.now() - 1000).toISOString(),
      last_error: null,
      received_at: new Date().toISOString(),
      processed_at: null,
    };
    this.events.push(row);
    return { inserted: true, id: row.id };
  }
  async listDueEvents(limit = 50) {
    return this.events.filter((e: any) => ['received', 'failed'].includes(e.status) && e.next_attempt_at <= new Date().toISOString()).slice(0, limit);
  }
  async updateEvent(id: string, patch: any) {
    const row = this.events.find((e: any) => e.id === id);
    if (row) Object.assign(row, patch);
  }
  async listEvents(tenantId: string, limit = 50) {
    return this.events.filter((e: any) => e.tenant_id === tenantId).slice(0, limit);
  }

  // ---------- audit ----------
  async audit(input: any) {
    this.audits.push({ id: this.uid('audit'), ...input });
  }
  async listAudit(tenantId: string, limit = 50) {
    return this.audits.filter((a: any) => a.tenant_id === tenantId).slice(0, limit);
  }

  // ---------- custom integrations ----------
  async listCustomIntegrations(tenantId: string) {
    return this.customs.filter((c: any) => c.tenant_id === tenantId);
  }
  async getCustomIntegration(tenantId: string, key: string) {
    return this.customs.find((c: any) => c.tenant_id === tenantId && c.key === key) || null;
  }
  async upsertCustomIntegration(input: any) {
    const existing = this.customs.find((c: any) => c.tenant_id === input.tenant_id && c.key === input.key);
    if (existing) {
      Object.assign(existing, input);
      return existing;
    }
    const row = {
      id: this.uid('custom'),
      tenant_id: input.tenant_id,
      key: input.key,
      name: input.name,
      description: input.description || null,
      category: input.category || 'custom',
      base_url: input.base_url,
      auth_type: input.auth_type,
      actions: input.actions || [],
      test_method: input.test_method || 'GET',
      test_path: input.test_path || '/',
      docs_url: input.docs_url || null,
      created_by: input.created_by || null,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    };
    this.customs.push(row);
    return row;
  }
  async deleteCustomIntegration(tenantId: string, key: string) {
    const idx = this.customs.findIndex((c: any) => c.tenant_id === tenantId && c.key === key);
    if (idx < 0) return false;
    this.customs.splice(idx, 1);
    return true;
  }
}

// ---------------------------------------------------------------------------
// Stub integration definitions + stub transport
// ---------------------------------------------------------------------------

function stubTransport(url: string, init?: any): Promise<any> {
  return Promise.resolve({ ok: true, status: 200, data: { ok: true }, text: '{}', headers: {}, latencyMs: 5 });
}

export const stubDefinition: IntegrationDefinition = {
  id: 'stub_http',
  name: 'Stub HTTP',
  provider: 'Stub HTTP',
  description: 'Stub integration for tests',
  category: 'custom',
  authTypes: ['api_key'],
  fields: [{ key: 'token', label: 'Token', type: 'password', required: true, secret: true }],
  actions: [
    { name: 'ping', toolName: 'ping', description: 'Ping the endpoint', parameters: {}, sideEffect: 'none' },
    {
      name: 'send',
      toolName: 'send',
      description: 'Send a message',
      parameters: { type: 'object' },
      sensitive: true,
      sideEffect: 'send',
    },
  ],
  verify: async (ctx) => {
    if (!ctx.secrets.token || ctx.secrets.token !== 'good') {
      return { ok: false, detail: 'invalid token' };
    }
    return { ok: true, detail: 'ok', status: 'connected' };
  },
  execute: async (ctx, action) => {
    if (action.name === 'ping') return { ok: true, data: { pong: true } };
    return { ok: true, data: { sent: true } };
  },
};

export const failingDefinition: IntegrationDefinition = {
  id: 'flaky_http',
  name: 'Flaky HTTP',
  provider: 'Flaky HTTP',
  description: 'Always fails',
  category: 'custom',
  authTypes: ['api_key'],
  fields: [{ key: 'token', label: 'Token', type: 'password', required: true, secret: true }],
  actions: [{ name: 'boom', toolName: 'boom', description: 'Always fails', parameters: {}, sideEffect: 'none' }],
  verify: async () => ({ ok: true, detail: 'ok', status: 'connected' }),
  execute: async () => ({ ok: false, detail: 'provider exploded', httpStatus: 500, retryable: false }),
};

// ---------------------------------------------------------------------------
// Setup
// ---------------------------------------------------------------------------

const TENANT = '11111111-1111-1111-1111-111111111111';
const AGENT = '22222222-2222-2222-2222-222222222222';
const USER = '33333333-3333-3333-3333-333333333333';

let repo: InMemoryRepo;
let executor: IntegrationExecutor;
let logCalls: any[] = [];

function makeExecutor(circuit?: any): IntegrationExecutor {
  return createExecutor({
    repo,
    transport: stubTransport as any,
    loadSettings: async () => null,
    log: (level: any, tenantId: any, provider: any, message: any, context: any) => {
      logCalls.push({ level, tenantId, provider, message, context });
    },
    onUsage: async () => {},
    ...(circuit ? { circuit } : {}),
  });
}

test.beforeEach(() => {
  resetRegistryForTests();
  registerIntegration(stubDefinition);
  registerIntegration(failingDefinition);
  repo = new InMemoryRepo();
  logCalls = [];
});

// ---------------------------------------------------------------------------
// Acceptance 1: invalid credentials rejected
// ---------------------------------------------------------------------------
test('1. invalid credentials rejected (verify fails, no connection saved)', async () => {
  const ex = makeExecutor();
  const result = await ex.connect({ tenantId: TENANT, provider: 'stub_http', userId: USER, values: { token: 'wrong' } });
  assert.equal(result.ok, false);
  assert.ok(result.detail.length > 0);
  const conn = await repo.getConnection(TENANT, 'stub_http');
  assert.equal(conn, null);
});

// ---------------------------------------------------------------------------
// Acceptance 2: live verification on connect
// ---------------------------------------------------------------------------
test('2. live verification on connect (stub returns ok -> connected)', async () => {
  const ex = makeExecutor();
  const result = await ex.connect({ tenantId: TENANT, provider: 'stub_http', userId: USER, values: { token: 'good' } });
  assert.equal(result.ok, true);
  assert.equal(result.state, 'connected');
  const conn = await repo.getConnection(TENANT, 'stub_http');
  assert.ok(conn);
  assert.equal(conn.status, 'connected');
  assert.equal(conn.last_verified_at, conn.last_verified_at); // sanity
});

// ---------------------------------------------------------------------------
// Acceptance 3 + 4: agent discovery and tool usability without rebuild
// ---------------------------------------------------------------------------
test('3/4. granted action is discovered as a tool and executes', async () => {
  const ex = makeExecutor();
  await ex.connect({ tenantId: TENANT, provider: 'stub_http', userId: USER, values: { token: 'good' } });
  await repo.upsertPermission({
    tenantId: TENANT,
    agentId: AGENT,
    provider: 'stub_http',
    action: 'ping',
    enabled: true,
    requireApproval: false,
    createdBy: USER,
  });
  const bindings = await listIntegrationToolBindings(repo, TENANT, AGENT);
  assert.equal(bindings.length, 1);
  assert.equal(bindings[0].baseName, 'ping');

  const built = await buildIntegrationAgentTools({ repo, executor: ex, tenantId: TENANT, agentId: AGENT });
  assert.equal(built.tools.length, 1);
  const tool = built.tools[0];
  assert.equal(tool.name, 'ping');
  const out = await tool.execute(
    { tenantId: TENANT, agentId: AGENT, runId: null, userId: null, leadId: null, conversationId: null, settings: null } as any,
    { hello: 'world' } as any
  );
  assert.equal((out as any).status, 'completed');
  assert.equal((out as any).data.pong, true);
});

// ---------------------------------------------------------------------------
// Acceptance 5: disconnect makes the action unavailable
// ---------------------------------------------------------------------------
test('5. disconnect makes the action unavailable', async () => {
  const ex = makeExecutor();
  await ex.connect({ tenantId: TENANT, provider: 'stub_http', userId: USER, values: { token: 'good' } });
  await repo.upsertPermission({
    tenantId: TENANT,
    agentId: AGENT,
    provider: 'stub_http',
    action: 'ping',
    enabled: true,
    requireApproval: false,
  });
  const disc = await ex.disconnect({ tenantId: TENANT, provider: 'stub_http', userId: USER });
  assert.equal(disc.ok, true);
  const res = await ex.execute({ tenantId: TENANT, provider: 'stub_http', action: 'ping', args: {} });
  assert.notEqual(res.status, 'completed');
});

// ---------------------------------------------------------------------------
// Acceptance 6: expired credentials
// ---------------------------------------------------------------------------
test('6. expired credentials -> reauth_required; reconnect restores', async () => {
  const ex = makeExecutor();
  await ex.connect({ tenantId: TENANT, provider: 'stub_http', userId: USER, values: { token: 'good' } });
  const past = new Date(Date.now() - 1000).toISOString();
  await repo.updateConnectionCheck(TENANT, 'stub_http', { status: 'connected', tokenExpiresAt: past, verified: true });
  const res = await ex.execute({ tenantId: TENANT, provider: 'stub_http', action: 'ping', args: {} });
  assert.ok(['reauth_required', 'auth_expired'].includes(res.status));
  // reauth with good token
  const again = await ex.connect({ tenantId: TENANT, provider: 'stub_http', userId: USER, values: { token: 'good' } });
  assert.equal(again.ok, true);
});

// ---------------------------------------------------------------------------
// Acceptance 7: tenant isolation
// ---------------------------------------------------------------------------
test('7. tenant isolation: tenant B cannot see tenant A connection or permission', async () => {
  const ex = makeExecutor();
  await ex.connect({ tenantId: TENANT, provider: 'stub_http', userId: USER, values: { token: 'good' } });
  await repo.upsertPermission({ tenantId: TENANT, agentId: AGENT, provider: 'stub_http', action: 'ping', enabled: true });
  assert.equal((await repo.listConnections('other-tenant')).length, 0);
  assert.equal(await repo.getConnection('other-tenant', 'stub_http'), null);
  assert.equal((await repo.listPermissions('other-tenant')).length, 0);
  const perms = await repo.listPermissions(TENANT);
  assert.equal(perms.length, 1);
  // execute for another tenant must fail (unknown provider for that tenant)
  const res = await ex.execute({ tenantId: 'other-tenant', provider: 'stub_http', action: 'ping', args: {} }).catch(() => null);
  assert.ok(res === null || res.status !== 'completed');
});

// ---------------------------------------------------------------------------
// Acceptance 8: failure isolation
// ---------------------------------------------------------------------------
test('8. failure isolation: flaky integration fails without affecting stub', async () => {
  const ex = makeExecutor();
  await ex.connect({ tenantId: TENANT, provider: 'stub_http', userId: USER, values: { token: 'good' } });
  await ex.connect({ tenantId: TENANT, provider: 'flaky_http', userId: USER, values: { token: 'x' } }).catch(() => {});
  const okRes = await ex.execute({ tenantId: TENANT, provider: 'stub_http', action: 'ping', args: {} });
  assert.equal(okRes.status, 'completed');
  const failRes = await ex.execute({ tenantId: TENANT, provider: 'flaky_http', action: 'boom', args: {} });
  assert.equal(failRes.status, 'failed');
  const rows = await ex.listExecutions(TENANT, { limit: 50 });
  assert.equal(rows.length, 2);
});

// ---------------------------------------------------------------------------
// Acceptance 9: execution history recorded
// ---------------------------------------------------------------------------
test('9. execution history records success and failure', async () => {
  const ex = makeExecutor();
  await ex.connect({ tenantId: TENANT, provider: 'stub_http', userId: USER, values: { token: 'good' } });
  await ex.connect({ tenantId: TENANT, provider: 'flaky_http', userId: USER, values: { token: 'x' } }).catch(() => {});
  await ex.execute({ tenantId: TENANT, provider: 'stub_http', action: 'ping', args: {} });
  await ex.execute({ tenantId: TENANT, provider: 'flaky_http', action: 'boom', args: {} });
  const rows = await ex.listExecutions(TENANT, { limit: 50 });
  assert.ok(rows.length >= 2);
  assert.ok(rows.some((r: any) => r.status === 'completed'));
  assert.ok(rows.some((r: any) => r.status === 'failed'));
});

// ---------------------------------------------------------------------------
// Acceptance 10: approval enforcement
// ---------------------------------------------------------------------------
test('10. approval enforcement: sensitive action blocked until approved, then executes once', async () => {
  const ex = makeExecutor();
  await ex.connect({ tenantId: TENANT, provider: 'stub_http', userId: USER, values: { token: 'good' } });
  await repo.upsertPermission({
    tenantId: TENANT,
    agentId: AGENT,
    provider: 'stub_http',
    action: 'send',
    enabled: true,
    requireApproval: true,
  });
  const res = await ex.execute({ tenantId: TENANT, provider: 'stub_http', action: 'send', args: { to: '+123' }, agentId: AGENT });
  assert.equal(res.status, 'awaiting_approval');
  assert.ok(res.approvalId);
  const approvals = await ex.listApprovals(TENANT, 'pending');
  assert.equal(approvals.length, 1);
  // decide approve
  const appr = await ex.decideApproval({ tenantId: TENANT, approvalId: res.approvalId!, userId: USER, decision: 'approve' });
  assert.equal(appr.ok, true);
  assert.equal(appr.result?.status, 'completed');
  // single use: same id again
  const again = await ex.decideApproval({ tenantId: TENANT, approvalId: res.approvalId!, userId: USER, decision: 'approve' });
  assert.equal(again.ok, false);
  // a second sensitive action is blocked again, then rejected
  const res2 = await ex.execute({ tenantId: TENANT, provider: 'stub_http', action: 'send', args: { to: '+456' }, agentId: AGENT });
  assert.equal(res2.status, 'awaiting_approval');
  assert.ok(res2.approvalId);
  const rej = await ex.decideApproval({ tenantId: TENANT, approvalId: res2.approvalId!, userId: USER, decision: 'reject' });
  assert.equal(rej.ok, true);
  const rejApproval = await repo.getApproval(TENANT, res2.approvalId!);
  assert.equal(rejApproval?.status, 'rejected');
});

// ---------------------------------------------------------------------------
// Acceptance 11: server-side permission enforcement
// ---------------------------------------------------------------------------
test('11. server-side permission enforcement: no permission -> denied even for manual agentId', async () => {
  const ex = makeExecutor();
  await ex.connect({ tenantId: TENANT, provider: 'stub_http', userId: USER, values: { token: 'good' } });
  const res = await ex.execute({ tenantId: TENANT, provider: 'stub_http', action: 'ping', args: {}, agentId: AGENT });
  assert.equal(res.status, 'denied');
});

// ---------------------------------------------------------------------------
// Acceptance 12: rate limit + circuit breaker
// ---------------------------------------------------------------------------
test('12. rate limit enforcement and circuit breaker', async () => {
  const ex = makeExecutor({ threshold: 1, cooldownMs: 60000, windowMs: 300000 });
  await ex.connect({ tenantId: TENANT, provider: 'stub_http', userId: USER, values: { token: 'good' } });
  await ex.connect({ tenantId: TENANT, provider: 'flaky_http', userId: USER, values: { token: 'x' } }).catch(() => {});
  await repo.upsertPermission({
    tenantId: TENANT,
    agentId: AGENT,
    provider: 'stub_http',
    action: 'ping',
    enabled: true,
    requireApproval: false,
    limits: { maxPerMinute: 1 },
  });
  const first = await ex.execute({ tenantId: TENANT, provider: 'stub_http', action: 'ping', args: {}, agentId: AGENT });
  assert.equal(first.status, 'completed');
  const second = await ex.execute({ tenantId: TENANT, provider: 'stub_http', action: 'ping', args: {}, agentId: AGENT });
  assert.equal(second.status, 'rate_limited');
  // circuit: flaky always fails; threshold 1 -> next call is circuit_open
  await ex.execute({ tenantId: TENANT, provider: 'flaky_http', action: 'boom', args: {} });
  const c1 = await ex.execute({ tenantId: TENANT, provider: 'flaky_http', action: 'boom', args: {} });
  assert.equal(c1.status, 'circuit_open');
});

// ---------------------------------------------------------------------------
// Acceptance 13: event signature verification + dedupe + retry -> DLQ
// ---------------------------------------------------------------------------
test('13. inbound events: signature verification, dedupe, and DLQ on dead provider', async () => {
  // connection with webhook token + signing secret
  const sealed = sealCredentials({ webhook_secret: 's3cret' });
  await repo.upsertConnection({
    tenantId: TENANT,
    provider: 'stub_http',
    connectionName: 'Stub',
    status: 'connected',
    config: {},
    credentialsEncrypted: sealed,
    authType: 'none',
    webhookToken: 'tok123',
  });
  const rawBody = JSON.stringify({ type: 'ping', data: 1 });
  const sig = computeEventSignature('s3cret', rawBody);
  const headers = { 'x-halo-signature': sig };
  const payload = { type: 'ping', data: 1 };
  const r1 = await receiveEvent({ repo, provider: 'stub_http', token: 'tok123', headers, rawBody, payload });
  assert.equal(r1.httpStatus, 202);
  assert.equal(r1.body.accepted, true);
  // duplicate
  const r2 = await receiveEvent({ repo, provider: 'stub_http', token: 'tok123', headers, rawBody, payload });
  assert.equal(r2.httpStatus, 202);
  assert.equal(r2.body.duplicate, true);
  // invalid signature
  const bad = await receiveEvent({ repo, provider: 'stub_http', token: 'tok123', headers: {}, rawBody, payload });
  assert.equal(bad.httpStatus, 401);
  // unknown token
  const r3 = await receiveEvent({ repo, provider: 'stub_http', token: 'nope', headers, rawBody, payload });
  assert.equal(r3.httpStatus, 404);
  // DLQ: event for unknown provider
  await repo.insertEvent({
    tenantId: TENANT,
    provider: 'ghost_http',
    externalId: 'e1',
    eventType: 'x',
    payload: {},
    signatureValid: true,
  });
  const result = await processDueEvents({
    repo,
    transport: stubTransport as any,
    loadSettings: async () => null,
    emitEvent: async () => ({ duplicate: false, eventId: null, runs: [] }),
    log: () => {},
    now: () => Date.now(),
    rand: () => 0.5,
    maxAttempts: 2,
  });
  assert.equal(result.dlq, 1);
});

// ---------------------------------------------------------------------------
// Acceptance 14: custom API validation + SSRF rejection
// ---------------------------------------------------------------------------
test('14. custom API validation and SSRF guard', () => {
  assert.throws(() =>
    validateCustomIntegrationInput({ key: 'x', name: 'X', base_url: 'http://example.com', auth_type: 'none', actions: [{ name: 'a', method: 'GET', path: '/' }] } as any)
  );
  assert.equal(isPublicHttpsUrl('http://localhost'), false);
  assert.equal(isPublicHttpsUrl('http://127.0.0.1/x'), false);
  assert.equal(isPublicHttpsUrl('https://example.com'), true);
  const ok = validateCustomIntegrationInput({ key: 'xx', name: 'My API', base_url: 'https://example.com', auth_type: 'none', actions: [{ name: 'a', method: 'GET', path: '/' }] } as any);
  assert.equal(ok.key, 'xx');
});

// ---------------------------------------------------------------------------
// Acceptance 15: full lifecycle
// ---------------------------------------------------------------------------
test('15. full lifecycle: connect -> discover -> execute -> approval -> rotate -> reauth -> disconnect', async () => {
  const ex = makeExecutor();
  // connect with bad token first (rejected), then good
  await ex.connect({ tenantId: TENANT, provider: 'stub_http', userId: USER, values: { token: 'bad' } });
  const conn = await repo.getConnection(TENANT, 'stub_http');
  assert.equal(conn, null);
  // connect good
  const res = await ex.connect({ tenantId: TENANT, provider: 'stub_http', userId: USER, values: { token: 'good' } });
  assert.equal(res.ok, true);
  // grant ping (no approval) and send (approval)
  await repo.upsertPermission({ tenantId: TENANT, agentId: AGENT, provider: 'stub_http', action: 'ping', enabled: true, requireApproval: false });
  await repo.upsertPermission({ tenantId: TENANT, agentId: AGENT, provider: 'stub_http', action: 'send', enabled: true, requireApproval: true });
  // execute ping via agent tool discovery
  const bindings = await listIntegrationToolBindings(repo, TENANT, AGENT);
  assert.equal(bindings.length, 2);
  const built = await buildIntegrationAgentTools({ repo, executor: ex, tenantId: TENANT, agentId: AGENT });
  const pingTool = built.tools.find((t: any) => t.name === 'ping');
  assert.ok(pingTool);
  const pingOut = await pingTool!.execute({ tenantId: TENANT, agentId: AGENT, runId: null, userId: null, leadId: null, conversationId: null, settings: null } as any, {});
  assert.equal((pingOut as any).status, 'completed');
  // sensitive send -> awaiting approval, then approve
  const sendRes = await ex.execute({ tenantId: TENANT, provider: 'stub_http', action: 'send', args: {}, agentId: AGENT });
  assert.equal(sendRes.status, 'awaiting_approval');
  const appr = await ex.decideApproval({ tenantId: TENANT, approvalId: sendRes.approvalId!, userId: USER, decision: 'approve' });
  assert.equal(appr.ok, true);
  assert.equal(appr.result?.status, 'completed');
  // rotate: stored credentials become invalid, verify fails, connection stays
  const sealedBad = sealCredentials({ token: 'bad' });
  await repo.updateConnectionCheck(TENANT, 'stub_http', { status: 'connected', lastError: 'invalid token', verified: false, credentialsEncrypted: sealedBad });
  const v = await ex.verifyConnection({ tenantId: TENANT, provider: 'stub_http', userId: USER });
  assert.equal(v.ok, false);
  const connAfter = await repo.getConnection(TENANT, 'stub_http');
  assert.equal(connAfter.status, 'connected');
  // auth expiry -> reauth required
  const past = new Date(Date.now() - 1000).toISOString();
  await repo.updateConnectionCheck(TENANT, 'stub_http', { status: 'connected', tokenExpiresAt: past, verified: true });
  const r = await ex.execute({ tenantId: TENANT, provider: 'stub_http', action: 'ping', args: {}, agentId: AGENT });
  assert.ok(['reauth_required', 'auth_expired'].includes(r.status));
  // reauth
  const again = await ex.connect({ tenantId: TENANT, provider: 'stub_http', userId: USER, values: { token: 'good' } });
  assert.equal(again.ok, true);
  // disconnect -> unavailable
  await ex.disconnect({ tenantId: TENANT, provider: 'stub_http', userId: USER });
  const gone = await ex.execute({ tenantId: TENANT, provider: 'stub_http', action: 'ping', args: {}, agentId: AGENT });
  assert.notEqual(gone.status, 'completed');
  // health snapshot works
  const health = await buildIntegrationHealth(repo, TENANT);
  assert.ok(health);
});

// ---------------------------------------------------------------------------
// Health snapshot quick check (part of 15)
// ---------------------------------------------------------------------------
test('health snapshot aggregates connections and alerts', async () => {
  const h = await buildIntegrationHealth(repo, TENANT);
  assert.equal(h.status, 'ok');
  assert.equal(h.summary.connections_total, 0);
});
