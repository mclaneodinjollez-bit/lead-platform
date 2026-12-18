import { Router } from 'express';
import crypto from 'crypto';
import { z } from 'zod';
import { AuthRequest, authenticate, tenantScope, requireTenant, requireRole } from '../middleware/auth';
import { parseBody } from '../utils/validation';
import auditLog from '../utils/audit';
import config from '../config';
import { checkEntitlement } from '../services/entitlements';
import { getIntegrationService } from '../services/integration-engine/service';
import { listIntegrations } from '../services/integration-engine/registry';
import { publicDefinition, ValidationError } from '../services/integration-engine/types';
import { publicConnection } from '../services/integration-engine/executor';
import {
  buildCustomDefinition,
  validateCustomIntegrationInput,
  customProviderId,
  customKeyFromProvider,
} from '../services/integration-engine/custom';
import { getIntegration } from '../services/integration-engine/registry';
import { listAgentIntegrationToolOptions, upsertAgentIntegrationPermission } from '../services/integration-engine/agent-tools';
import { buildIntegrationHealth } from '../services/integration-engine/health';
import { sealCredentials } from '../services/integration-engine/vault';

// Universal Integration Engine API: catalog, connect/verify/disconnect,
// per-agent permissions, executions, approvals, events, audit, health and
// the custom API builder. Mutations are admin/sales_manager. Tenant scoping
// comes from the auth middleware (req.tenantId).
const router = Router();
router.use(authenticate);
router.use(tenantScope);
router.use(requireTenant);

function baseUrl(): string {
  return String(config.baseUrl || process.env.BASE_URL || '').replace(/\/+$/, '');
}

function eventUrlFor(provider: string, token: string): string {
  return `${baseUrl()}/api/integration-events/${provider}?token=${token}`;
}

const CUSTOM_SECRET_KEYS = ['token', 'api_key', 'username', 'password', 'headers', 'webhook_secret'];

function splitSecretValues(input: Record<string, any>): { clean: Record<string, any>; secrets: Record<string, any> } {
  const clean: Record<string, any> = { ...input };
  const secrets: Record<string, any> = {};
  for (const key of CUSTOM_SECRET_KEYS) {
    if (Object.prototype.hasOwnProperty.call(clean, key) && clean[key] !== undefined) {
      secrets[key] = clean[key];
      delete clean[key];
    }
  }
  return { clean, secrets };
}

// ---------- Catalog ----------
router.get('/catalog', async (req: AuthRequest, res) => {
  try {
    const tenantId = (req as any).tenantId;
    const service = getIntegrationService();
    const [agents, perms, customRows] = await Promise.all([
      service.repo.listAgents(tenantId),
      service.repo.listPermissions(tenantId),
      service.repo.listCustomIntegrations(tenantId),
    ]);
    const agentName = new Map(agents.map((a) => [a.id, a.name]));

    const integrations: any[] = [];
    for (const def of listIntegrations()) {
      const row = await service.repo.getConnection(tenantId, def.id);
      const conn = publicConnection(row);
      const eventUrl = row?.webhook_token && def.triggers && def.triggers.length > 0
        ? eventUrlFor(def.id, row.webhook_token)
        : null;
      integrations.push({
        ...publicDefinition(def),
        connection: conn,
        state: conn ? conn.status : null,
        webhook_url: eventUrl,
      });
    }
    for (const row of customRows) {
      const def = buildCustomDefinition(row);
      const con = await service.repo.getConnection(tenantId, customProviderId(row.key));
      const conn = publicConnection(con);
      integrations.push({
        ...publicDefinition(def),
        connection: conn,
        state: conn ? conn.status : null,
        webhook_url: null,
      });
    }

    const categoriesMap = new Map<string, number>();
    for (const item of integrations) {
      const cat = item.category || 'custom';
      categoriesMap.set(cat, (categoriesMap.get(cat) || 0) + 1);
    }
    const categories = Array.from(categoriesMap.entries()).map(([id, count]) => ({ id, count }));

    res.json({
      integrations,
      categories,
      agents,
      permissions: perms.map((p) => ({ ...p, agent_name: agentName.get(p.agent_id) || null })),
    });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// ---------- Connect ----------
const connectSchema = z.object({
  provider: z.string().trim().min(1, 'provider is required'),
  values: z.record(z.any()).optional(),
  config: z.record(z.any()).optional(),
  secrets: z.record(z.any()).optional(),
  connection_name: z.string().trim().max(120).optional(),
  scopes: z.array(z.string()).optional(),
  metadata: z.record(z.any()).optional(),
});

router.post('/connect', requireRole('admin', 'sales_manager'), async (req: AuthRequest, res) => {
  const parsed = parseBody(connectSchema, req.body);
  if (!parsed.ok) return res.status(400).json({ error: parsed.error });
  try {
    const tenantId = (req as any).tenantId;
    const service = getIntegrationService();
    const provider = parsed.data.provider;
    const isKnown = Boolean(getIntegration(provider)) || customKeyFromProvider(provider) !== null;
    if (!isKnown) {
      return res.status(400).json({ error: 'Unknown integration provider.' });
    }
    const existing = await service.repo.getConnection(tenantId, provider);
    if (!existing) {
      // New connections need a marketplace entitlement, like the legacy UI.
      const quota = await checkEntitlement(tenantId, 'marketplace');
      if (!quota.allowed) {
        return res.status(403).json({ error: quota.reason || 'Plan limit reached', code: 'plan_limit', limit: quota.limit, used: quota.used });
      }
    }
    const result = await service.executor.connect({
      tenantId,
      provider,
      userId: req.user!.id,
      connectionName: parsed.data.connection_name || null,
      values: parsed.data.values,
      config: parsed.data.config,
      secrets: parsed.data.secrets,
      scopes: parsed.data.scopes,
      metadata: parsed.data.metadata,
    });
    if (!result.ok) {
      return res.status(422).json({
        ok: false,
        error: result.detail,
        detail: result.detail,
        state: result.state,
        connection: result.connection,
      });
    }
    return res.json({ ...result, ok: true });
  } catch (err: any) {
    if (err instanceof ValidationError) return res.status(400).json({ error: err.message });
    throw err;
  }
});

// ---------- Verify / disconnect ----------
router.post('/:provider/verify', requireRole('admin', 'sales_manager'), async (req: AuthRequest, res) => {
  try {
    const tenantId = (req as any).tenantId;
    const provider = String(req.params.provider || '');
    const service = getIntegrationService();
    if (!getIntegration(provider) && customKeyFromProvider(provider) === null) {
      return res.status(400).json({ error: 'Unknown integration provider.' });
    }
    const result = await service.executor.verifyConnection({ tenantId, provider, userId: req.user!.id });
    res.json(result);
  } catch (err: any) {
    if (err instanceof ValidationError) return res.status(400).json({ error: err.message });
    res.status(500).json({ error: err.message });
  }
});

router.post('/:provider/disconnect', requireRole('admin', 'sales_manager'), async (req: AuthRequest, res) => {
  try {
    const tenantId = (req as any).tenantId;
    const provider = String(req.params.provider || '');
    const service = getIntegrationService();
    if (!getIntegration(provider) && customKeyFromProvider(provider) === null) {
      return res.status(400).json({ error: 'Unknown integration provider.' });
    }
    const result = await service.executor.disconnect({ tenantId, provider, userId: req.user!.id });
    if (!result.ok) return res.status(404).json({ error: result.detail });
    res.json(result);
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

router.delete('/connections/:provider', requireRole('admin', 'sales_manager'), async (req: AuthRequest, res) => {
  try {
    const tenantId = (req as any).tenantId;
    const provider = String(req.params.provider || '');
    const service = getIntegrationService();
    if (!(await service.repo.getConnection(tenantId, provider))) {
      return res.status(404).json({ error: 'Connection not found.' });
    }
    const removed = await service.repo.deleteConnection(tenantId, provider);
    if (!removed) return res.status(404).json({ error: 'Connection not found.' });
    await auditLog({
      tenantId,
      userId: req.user!.id,
      action: 'integration.deleted',
      entityType: 'integration_connection',
      entityId: provider,
      details: { provider },
    });
    res.json({ ok: true, message: 'Connection removed' });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// ---------- Agent permissions ----------
const permissionSchema = z.object({
  agent_id: z.string().trim().min(1, 'agent_id is required'),
  provider: z.string().trim().min(1),
  action: z.string().trim().min(1),
  enabled: z.boolean(),
  require_approval: z.boolean().optional(),
  limits: z.record(z.any()).optional(),
}).strict();

router.get('/permissions', async (req: AuthRequest, res) => {
  try {
    const tenantId = (req as any).tenantId;
    const agentId = typeof req.query.agent_id === 'string' && req.query.agent_id ? req.query.agent_id : null;
    const perms = await getIntegrationService().repo.listPermissions(tenantId, agentId);
    res.json({ permissions: perms });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

router.put('/permissions', requireRole('admin', 'sales_manager'), async (req: AuthRequest, res) => {
  const parsed = parseBody(permissionSchema, req.body);
  if (!parsed.ok) return res.status(400).json({ error: parsed.error });
  try {
    const tenantId = (req as any).tenantId;
    const permission = await upsertAgentIntegrationPermission(getIntegrationService().repo, {
      tenantId,
      agentId: parsed.data.agent_id,
      provider: parsed.data.provider,
      action: parsed.data.action,
      enabled: parsed.data.enabled,
      requireApproval: parsed.data.require_approval,
      limits: parsed.data.limits,
      createdBy: req.user!.id,
    });
    await auditLog({
      tenantId,
      userId: req.user!.id,
      action: 'integration.permission_updated',
      entityType: 'integration_permissions',
      entityId: permission.id,
      details: { agent_id: permission.agent_id, provider: permission.provider, action: permission.action, enabled: permission.enabled },
    });
    res.json({ permission });
  } catch (err: any) {
    if (err instanceof ValidationError) return res.status(400).json({ error: err.message });
    res.status(500).json({ error: err.message });
  }
});

// All integration actions for an agent, with their grant state.
router.get('/agent-tools', async (req: AuthRequest, res) => {
  try {
    const tenantId = (req as any).tenantId;
    const agentId = typeof req.query.agent_id === 'string' && req.query.agent_id ? req.query.agent_id : null;
    const options = await listAgentIntegrationToolOptions(getIntegrationService().repo, tenantId, agentId);
    res.json({ tools: options });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// ---------- Executions / approvals / events / audit / health ----------
router.get('/executions', async (req: AuthRequest, res) => {
  try {
    const tenantId = (req as any).tenantId;
    const provider = typeof req.query.provider === 'string' ? req.query.provider : null;
    const status = typeof req.query.status === 'string' ? req.query.status : null;
    const limitRaw = Number.parseInt(String(req.query.limit || '30'), 10);
    const limit = Number.isFinite(limitRaw) ? Math.min(Math.max(limitRaw, 1), 200) : 30;
    const rows = await getIntegrationService().executor.listExecutions(tenantId, { provider: provider || undefined, status: status || undefined, limit });
    res.json({ executions: rows });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

router.get('/approvals', async (req: AuthRequest, res) => {
  try {
    const tenantId = (req as any).tenantId;
    const status = typeof req.query.status === 'string' && req.query.status ? req.query.status : undefined;
    const limitRaw = Number.parseInt(String(req.query.limit || '50'), 10);
    const limit = Number.isFinite(limitRaw) ? Math.min(Math.max(limitRaw, 1), 200) : 50;
    const rows = await getIntegrationService().executor.listApprovals(tenantId, status, limit);
    res.json({ approvals: rows });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

const decideSchema = z.object({ decision: z.enum(['approve', 'reject']), note: z.string().trim().max(500).optional() }).strict();

router.post('/approvals/:id/decide', requireRole('admin', 'sales_manager'), async (req: AuthRequest, res) => {
  const parsed = parseBody(decideSchema, req.body);
  if (!parsed.ok) return res.status(400).json({ error: parsed.error });
  try {
    const tenantId = (req as any).tenantId;
    const service = getIntegrationService();
    const result = await service.executor.decideApproval({
      tenantId,
      approvalId: String(req.params.id || ''),
      userId: req.user!.id,
      decision: parsed.data.decision,
      note: parsed.data.note || null,
    });
    if (!result.ok) {
      const status = result.httpStatus && result.httpStatus >= 400 ? result.httpStatus : 409;
      return res.status(status).json({ ok: false, error: result.error || 'Approval decision rejected.', approval: result.approval });
    }
    return res.json({ ok: true, approval: result.approval, result: result.result || null });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

router.get('/events', async (req: AuthRequest, res) => {
  try {
    const tenantId = (req as any).tenantId;
    const limitRaw = Number.parseInt(String(req.query.limit || '50'), 10);
    const limit = Number.isFinite(limitRaw) ? Math.min(Math.max(limitRaw, 1), 200) : 50;
    const rows = await getIntegrationService().repo.listEvents(tenantId, limit);
    res.json({ events: rows });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

router.get('/audit', async (req: AuthRequest, res) => {
  try {
    const tenantId = (req as any).tenantId;
    const limitRaw = Number.parseInt(String(req.query.limit || '50'), 10);
    const limit = Number.isFinite(limitRaw) ? Math.min(Math.max(limitRaw, 1), 200) : 50;
    const rows = await getIntegrationService().repo.listAudit(tenantId, limit);
    res.json({ audit: rows });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

router.get('/health', async (req: AuthRequest, res) => {
  try {
    const tenantId = (req as any).tenantId;
    const health = await buildIntegrationHealth(getIntegrationService().repo, tenantId);
    res.json(health);
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// ---------- Manual action run (API trigger) ----------
const runSchema = z.object({
  provider: z.string().trim().min(1),
  action: z.string().trim().min(1),
  args: z.record(z.any()).optional(),
  idempotency_key: z.string().trim().max(200).optional(),
}).strict();

const STATUS_HTTP: Record<string, number> = {
  completed: 200,
  failed: 502,
  denied: 403,
  rate_limited: 429,
  circuit_open: 503,
  reauth_required: 409,
};

router.post('/actions/run', async (req: AuthRequest, res) => {
  const parsed = parseBody(runSchema, req.body);
  if (!parsed.ok) return res.status(400).json({ error: parsed.error });
  try {
    const tenantId = (req as any).tenantId;
    const service = getIntegrationService();
    const result = await service.executor.execute({
      tenantId,
      provider: parsed.data.provider,
      action: parsed.data.action,
      args: parsed.data.args || {},
      userId: req.user!.id,
      source: 'api',
      idempotencyKey: parsed.data.idempotency_key || null,
    });
    const httpStatus = STATUS_HTTP[result.status] || 200;
    res.status(httpStatus).json({ ok: result.status === 'completed', result });
  } catch (err: any) {
    if (err instanceof ValidationError) return res.status(400).json({ error: err.message });
    res.status(500).json({ error: err.message });
  }
});

// ---------- Custom API builder ----------
router.get('/custom', async (req: AuthRequest, res) => {
  try {
    const tenantId = (req as any).tenantId;
    const rows = await getIntegrationService().repo.listCustomIntegrations(tenantId);
    res.json({ custom_integrations: rows });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

router.post('/custom', requireRole('admin', 'sales_manager'), async (req: AuthRequest, res) => {
  try {
    const tenantId = (req as any).tenantId;
    const service = getIntegrationService();
    const { clean, secrets } = splitSecretValues(req.body || {});
    const normalized = validateCustomIntegrationInput(clean);

    // Required auth values (validated before anything is stored).
    const requiredKeys: string[] = [];
    if (normalized.auth_type === 'bearer') requiredKeys.push('token');
    else if (normalized.auth_type === 'api_key') requiredKeys.push('api_key');
    else if (normalized.auth_type === 'basic') requiredKeys.push('username', 'password');
    else if (normalized.auth_type === 'custom_headers') requiredKeys.push('headers');
    for (const key of requiredKeys) {
      if (secrets[key] === undefined || secrets[key] === null || String(secrets[key]).trim() === '') {
        throw new ValidationError(`Missing required field: ${key}`);
      }
    }

    const provider = customProviderId(normalized.key);
    const record = await service.repo.upsertCustomIntegration({
      tenant_id: tenantId,
      key: normalized.key,
      name: normalized.name,
      description: normalized.description,
      category: normalized.category,
      base_url: normalized.base_url,
      auth_type: normalized.auth_type,
      actions: normalized.actions,
      test_method: normalized.test_method,
      test_path: normalized.test_path,
      docs_url: normalized.docs_url,
      created_by: req.user!.id,
    });
    const built = buildCustomDefinition(record as any);

    // Seal the secret values provided for the connection auth.
    const authSecrets: Record<string, any> = {};
    if (normalized.auth_type === 'bearer' && secrets.token) authSecrets.token = secrets.token;
    if (normalized.auth_type === 'api_key' && secrets.api_key) authSecrets.api_key = secrets.api_key;
    if (normalized.auth_type === 'api_key' && secrets.api_key_header) authSecrets.api_key_header = secrets.api_key_header;
    if (normalized.auth_type === 'basic') {
      if (secrets.username) authSecrets.username = secrets.username;
      if (secrets.password) authSecrets.password = secrets.password;
    }
    if (normalized.auth_type === 'custom_headers' && secrets.headers) authSecrets.headers = secrets.headers;
    if (secrets.webhook_secret) authSecrets.webhook_secret = secrets.webhook_secret;

    const credentialsEncrypted = Object.keys(authSecrets).length > 0 ? sealCredentials(authSecrets) : null;
    const webhookToken = built.triggers && built.triggers.length > 0 ? crypto.randomBytes(24).toString('hex') : null;
    // Store a connection row in "configured" state; the test endpoint flips
    // it to connected only after a live test passes.
    await service.repo.upsertConnection({
      tenantId,
      provider,
      connectionName: record.name,
      status: 'configured',
      config: { base_url: normalized.base_url },
      credentialsEncrypted,
      authType: normalized.auth_type as any,
      authStatus: null,
      tokenExpiresAt: null,
      webhookToken,
      scopes: [],
      lastError: null,
      connectedBy: req.user!.id,
      metadata: { base_url: normalized.base_url },
    });
    await auditLog({
      tenantId,
      userId: req.user!.id,
      action: 'custom.created',
      entityType: 'custom_integrations',
      entityId: record.id,
      details: { key: normalized.key, auth_type: normalized.auth_type },
    });
    res.status(201).json({ custom: record, definition: publicDefinition(built) });
  } catch (err: any) {
    if (err instanceof ValidationError) return res.status(400).json({ error: err.message });
    res.status(500).json({ error: err.message });
  }
});

router.post('/custom/:key/test', requireRole('admin', 'sales_manager'), async (req: AuthRequest, res) => {
  try {
    const tenantId = (req as any).tenantId;
    const service = getIntegrationService();
    const key = String(req.params.key || '');
    if (!/^[a-z0-9_]{2,30}$/.test(key)) return res.status(400).json({ error: 'Invalid custom integration key.' });
    const row = await service.repo.getCustomIntegration(tenantId, key);
    if (!row) return res.status(404).json({ error: 'Custom integration not found.' });
    const values = (req.body && typeof req.body === 'object' && !Array.isArray(req.body) ? req.body.values : null) || {};
    const result = await service.executor.testDraft({ tenantId, provider: customProviderId(key), values });
    if (result.ok && result.status === 'connected') {
      await service.repo.updateConnectionCheck(tenantId, customProviderId(key), {
        status: 'connected',
        lastError: null,
        authStatus: 'verified',
        verified: true,
      });
    }
    res.json({ ok: result.ok, detail: result.detail, meta: result.meta || null });
  } catch (err: any) {
    if (err instanceof ValidationError) return res.status(400).json({ error: err.message });
    res.status(500).json({ error: err.message });
  }
});

router.delete('/custom/:key', requireRole('admin', 'sales_manager'), async (req: AuthRequest, res) => {
  try {
    const tenantId = (req as any).tenantId;
    const key = String(req.params.key || '');
    const service = getIntegrationService();
    const row = await service.repo.getCustomIntegration(tenantId, key);
    if (!row) return res.status(404).json({ error: 'Custom integration not found.' });
    const removed = await service.repo.deleteCustomIntegration(tenantId, key);
    if (!removed) return res.status(404).json({ error: 'Custom integration not found.' });
    await service.repo.disconnectConnection(tenantId, customProviderId(key));
    await auditLog({
      tenantId,
      userId: req.user!.id,
      action: 'custom.deleted',
      entityType: 'custom_integrations',
      entityId: key,
      details: { key },
    });
    res.json({ ok: true, message: 'Custom integration removed' });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

export default router;

// ---------------------------------------------------------------------------
// Public inbound event receiver. Mounted without authentication on
// /api/integration-events/:provider. The tenant is resolved only from the
// connection's unguessable webhook token; signatures are verified with the
// connection's signing secret and deliveries are deduped/idempotent.
// ---------------------------------------------------------------------------

export const integrationEventRouter = Router();
integrationEventRouter.post('/:provider', async (req, res) => {
  try {
    const service = getIntegrationService();
    const token = String(req.query.token || (req.headers as any)['x-halo-event-token'] || '').trim();
    let rawBody: string | Buffer;
    const rawBuf = (req as any).rawBody;
    if (Buffer.isBuffer(rawBuf)) rawBody = rawBuf;
    else if (rawBuf) rawBody = Buffer.from(String(rawBuf));
    else rawBody = Buffer.from(JSON.stringify(req.body && typeof req.body === 'object' && !Array.isArray(req.body) ? req.body : {}));
    const payload = req.body && typeof req.body === 'object' && !Array.isArray(req.body) ? req.body : null;
    const result = await service.receive({
      provider: String(req.params.provider || '').trim(),
      token,
      headers: req.headers,
      rawBody,
      payload,
    });
    res.status(result.httpStatus).json(result.body);
  } catch (err: any) {
    res.status(500).json({ error: 'Event intake failed' });
  }
});
