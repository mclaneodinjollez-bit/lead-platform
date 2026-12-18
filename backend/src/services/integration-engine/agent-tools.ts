import { z } from 'zod';
import { connectionState } from './auth';
import { resolveDefinitionForTenant, type ExecuteResult, type IntegrationExecutor } from './executor';
import { ValidationError, type IntegrationActionSpec, type IntegrationDefinition } from './types';
import type { IntegrationRepository, PermissionRecord } from './repository';
import { AGENT_TOOLS, type AgentTool, type ToolSideEffect } from '../agents/tools';

// Phase 4: automatic discovery of integration actions for agents.
//
// A tool is discovered for an agent only when ALL of these hold server-side:
//   1. an enabled `integration_permissions` row exists for (agent, provider, action)
//   2. the provider connection is currently in the `connected` state
//   3. the provider definition (built-in, bridged legacy or tenant custom API)
//      still exposes that action
//
// The model only ever sees the granted tools. Executions still re-check the
// permission, lifecycle, limits and approvals inside the executor, so a
// tampered tool call can never bypass policy.

export interface IntegrationToolBinding {
  /** Unique, model-facing tool name (e.g. send_email or send_email__smsug). */
  toolName: string;
  /** Original action tool name from the adapter contract. */
  baseName: string;
  provider: string;
  providerName: string;
  action: IntegrationActionSpec;
  definition: IntegrationDefinition;
  permission: PermissionRecord;
}

function safeToolName(value: string): string {
  const cleaned = String(value || '')
    .replace(/[^a-zA-Z0-9_-]/g, '_')
    .replace(/_+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 64);
  return cleaned || 'integration_action';
}

function defaultSideEffect(action: IntegrationActionSpec): ToolSideEffect {
  if (action.sideEffect) return action.sideEffect;
  if (action.unified === 'GENERATE_AI_RESPONSE' || action.unified === 'SEARCH_CONTACTS' || action.unified === 'READ_SPREADSHEET') {
    return 'none';
  }
  return 'write';
}

// Lists every connective integration action the agent is allowed to use right
// now (permission enabled + connection connected). Deterministic order.
export async function listIntegrationToolBindings(
  repo: IntegrationRepository,
  tenantId: string,
  agentId: string
): Promise<IntegrationToolBinding[]> {
  const [permissions, connections] = await Promise.all([
    repo.listPermissions(tenantId, agentId || null),
    repo.listConnections(tenantId),
  ]);
  const connected = new Set(
    connections.filter((c) => connectionState(c) === 'connected').map((c) => c.provider)
  );
  const bindings: IntegrationToolBinding[] = [];
  for (const permission of permissions) {
    if (!permission.enabled) continue;
    if (!connected.has(permission.provider)) continue;
    const def = await resolveDefinitionForTenant(repo, tenantId, permission.provider);
    if (!def) continue;
    const action = def.actions.find((a) => a.name === permission.action);
    if (!action) continue;
    bindings.push({
      toolName: '',
      baseName: safeToolName(action.toolName || action.name),
      provider: def.id,
      providerName: def.name,
      action,
      definition: def,
      permission,
    });
  }
  bindings.sort((a, b) => (a.provider === b.provider ? a.action.name.localeCompare(b.action.name) : a.provider.localeCompare(b.provider)));

  // Resolve collisions: if two connected providers expose the same action tool
  // name, or a name overlaps a built-in agent tool, namespace it with the
  // provider id so each grant stays individually addressable.
  const providersPerBase = new Map<string, Set<string>>();
  for (const b of bindings) {
    if (!providersPerBase.has(b.baseName)) providersPerBase.set(b.baseName, new Set());
    providersPerBase.get(b.baseName)!.add(b.provider);
  }
  const used = new Set<string>(Object.keys(AGENT_TOOLS));
  for (const b of bindings) {
    const needsSuffix = (providersPerBase.get(b.baseName)?.size || 0) > 1 || used.has(b.baseName);
    let name = needsSuffix ? safeToolName(`${b.baseName}__${b.provider}`) : b.baseName;
    let n = 2;
    while (used.has(name)) {
      name = safeToolName(`${b.baseName}__${b.provider}_${n}`);
      n += 1;
    }
    used.add(name);
    b.toolName = name;
  }
  return bindings;
}

export function mapExecuteResult(res: ExecuteResult, providerName: string, actionName: string): Record<string, any> {
  if (res.status === 'completed') {
    return {
      ok: true,
      status: 'completed',
      provider: providerName,
      action: actionName,
      execution_id: res.executionId,
      cached: Boolean(res.cached),
      data: res.data ?? null,
      detail: res.detail || 'Completed.',
    };
  }
  if (res.status === 'awaiting_approval') {
    return {
      ok: false,
      status: 'awaiting_approval',
      provider: providerName,
      action: actionName,
      execution_id: res.executionId,
      approval_id: res.approvalId || null,
      detail: res.detail || 'This action requires human approval. It has not run yet.',
    };
  }
  return {
    ok: false,
    status: res.status,
    provider: providerName,
    action: actionName,
    execution_id: res.executionId,
    error: res.error || res.detail || 'Action did not complete.',
    ...(res.retryAfterSeconds ? { retry_after_seconds: res.retryAfterSeconds } : {}),
  };
}

export interface BuildIntegrationToolsInput {
  repo: IntegrationRepository;
  executor: IntegrationExecutor;
  tenantId: string;
  agentId: string;
}

export interface BuiltIntegrationTools {
  tools: AgentTool[];
  bindings: IntegrationToolBinding[];
}

export async function buildIntegrationAgentTools(input: BuildIntegrationToolsInput): Promise<BuiltIntegrationTools> {
  const bindings = await listIntegrationToolBindings(input.repo, input.tenantId, input.agentId);
  const tools: AgentTool[] = bindings.map((binding) => {
    const approvalNote =
      binding.action.sensitive || binding.permission.require_approval
        ? ' Requires human approval before it executes.'
        : '';
    return {
      name: binding.toolName,
      description: `${binding.action.description} (${binding.providerName})${approvalNote}`,
      sideEffect: defaultSideEffect(binding.action),
      parameters: binding.action.parameters || { type: 'object', properties: {}, additionalProperties: true },
      // Adapter-level validators enforce the strict schema inside the executor;
      // here we only require a JSON object so provider-specific schemas work.
      schema: z.object({}).passthrough(),
      async execute(ctx, args) {
        const validated = args && typeof args === 'object' && !Array.isArray(args) ? args : {};
        try {
          const res = await input.executor.execute({
            tenantId: ctx.tenantId || input.tenantId,
            provider: binding.provider,
            action: binding.action.name,
            args: validated,
            agentId: ctx.agentId || input.agentId,
            userId: ctx.userId || null,
            runId: ctx.runId || null,
            source: 'agent',
          });
          return mapExecuteResult(res, binding.providerName, binding.action.name);
        } catch (err: any) {
          const message = String(err?.message || 'Integration action failed').slice(0, 300);
          return {
            ok: false,
            status: 'failed',
            provider: binding.providerName,
            action: binding.action.name,
            error: message,
          };
        }
      },
    };
  });
  return { tools, bindings };
}

// Runtime entry point used by the agent loop. Resolves the shared production
// executor lazily so the pure helpers above stay testable with injected deps.
export async function getRuntimeIntegrationTools(tenantId: string, agentId: string): Promise<AgentTool[]> {
  const { getIntegrationService } = await import('./service');
  const service = getIntegrationService();
  const built = await buildIntegrationAgentTools({ repo: service.repo, executor: service.executor, tenantId, agentId });
  return built.tools;
}

// ---------- Permission management helpers (agent tools UI + API) ----------

export function integrationToolKey(provider: string, action: string): string {
  return `integration:${provider}:${action}`;
}

export function parseIntegrationToolKey(name: string): { provider: string; action: string } | null {
  const raw = String(name || '').trim();
  if (!raw.startsWith('integration:')) return null;
  const rest = raw.slice('integration:'.length);
  const idx = rest.indexOf(':');
  if (idx <= 0) return null;
  const provider = rest.slice(0, idx);
  const action = rest.slice(idx + 1);
  if (!/^[a-z0-9_]{1,60}$/.test(provider)) return null;
  if (!/^[a-z0-9_]{1,80}$/.test(action)) return null;
  return { provider, action };
}

export async function resolveGrantTarget(
  repo: IntegrationRepository,
  tenantId: string,
  provider: string,
  action: string
): Promise<{ definition: IntegrationDefinition; action: IntegrationActionSpec }> {
  const definition = await resolveDefinitionForTenant(repo, tenantId, provider);
  if (!definition) throw new ValidationError('Unknown integration provider.');
  const spec = definition.actions.find((a) => a.name === action);
  if (!spec) throw new ValidationError('Unknown action for this integration.');
  return { definition, action: spec };
}

export function sanitizePermissionLimits(raw: any): Record<string, any> {
  const out: Record<string, any> = {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
  const bounds: Record<string, [number, number]> = {
    maxPerMinute: [1, 600],
    maxPerHour: [1, 10000],
    maxPerDay: [1, 100000],
    timeoutMs: [1000, 60000],
    retries: [0, 5],
  };
  for (const [key, [min, max]] of Object.entries(bounds)) {
    if (raw[key] === undefined || raw[key] === null || raw[key] === '') continue;
    const n = Number(raw[key]);
    if (!Number.isFinite(n)) continue;
    out[key] = Math.min(Math.max(Math.floor(n), min), max);
  }
  return out;
}

export async function upsertAgentIntegrationPermission(
  repo: IntegrationRepository,
  input: {
    tenantId: string;
    agentId: string;
    provider: string;
    action: string;
    enabled: boolean;
    requireApproval?: boolean;
    limits?: Record<string, any>;
    createdBy?: string | null;
  }
): Promise<PermissionRecord> {
  const agents = await repo.listAgents(input.tenantId);
  if (!agents.some((a) => a.id === input.agentId)) throw new ValidationError('Agent not found.');
  const { action } = await resolveGrantTarget(repo, input.tenantId, input.provider, input.action);
  const requireApproval = Boolean(input.requireApproval) || Boolean(action.sensitive);
  return repo.upsertPermission({
    tenantId: input.tenantId,
    agentId: input.agentId,
    provider: input.provider,
    action: action.name,
    enabled: Boolean(input.enabled),
    requireApproval,
    limits: sanitizePermissionLimits(input.limits),
    createdBy: input.createdBy || null,
  });
}

// Everything the agent tools UI needs: all integration actions with their
// current grant state for this agent, plus live connection availability.
export async function listAgentIntegrationToolOptions(repo: IntegrationRepository, tenantId: string, agentId?: string | null) {
  const [connections, permissions, customRows] = await Promise.all([
    repo.listConnections(tenantId),
    repo.listPermissions(tenantId, agentId),
    repo.listCustomIntegrations(tenantId),
  ]);
  const { listIntegrations } = await import('./registry');
  const { buildCustomDefinition } = await import('./custom');
  const defs: IntegrationDefinition[] = [...listIntegrations(), ...customRows.map((row) => buildCustomDefinition(row))];
  const connByProvider = new Map(connections.map((c) => [c.provider, c]));
  const permByKey = new Map(permissions.map((p) => [`${p.provider}:${p.action}`, p]));
  const out: any[] = [];
  for (const def of defs) {
    const conn = connByProvider.get(def.id) || null;
    const state = connectionState(conn);
    for (const action of def.actions) {
      const perm = permByKey.get(`${def.id}:${action.name}`) || null;
      out.push({
        name: integrationToolKey(def.id, action.name),
        kind: 'integration',
        provider: def.id,
        provider_name: def.name,
        action: action.name,
        tool_name: action.toolName,
        unified: action.unified || null,
        description: action.description,
        sideEffect: defaultSideEffect(action),
        parameters: action.parameters,
        sensitive: Boolean(action.sensitive),
        enabled: Boolean(perm?.enabled),
        requires_approval: Boolean(action.sensitive || perm?.require_approval),
        limits: perm?.limits || {},
        config: {},
        connection_state: state,
        available: state === 'connected',
      });
    }
  }
  return out;
}
