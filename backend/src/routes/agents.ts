import { Router } from 'express';
import { z } from 'zod';
import { AuthRequest, authenticate, tenantScope, requireTenant, requireRole, requireActiveSubscription } from '../middleware/auth';
import pool from '../db/connection';
import auditLog from '../utils/audit';
import { isUuid, parseBody } from '../utils/validation';
import { getTenantSettings } from '../services/tenant-settings';
import { runAgent } from '../services/agents/runtime';
import { createHandover, getAgentTools, toolCatalogue } from '../services/agents/tools';
import { getIntegrationService } from '../services/integration-engine/service';
import { parseIntegrationToolKey, upsertAgentIntegrationPermission } from '../services/integration-engine/agent-tools';
import { ValidationError } from '../services/integration-engine/types';
import {
  AGENT_ROLE_PRESETS,
  agentRoleById,
  agentConfigFromSettings,
  agentConfigToSettingsFields,
  normalizeAgentConfig,
  type AgentConfig,
} from '../utils/agents';

const router = Router();
router.use(authenticate);
router.use(tenantScope);
router.use(requireTenant);

// Role catalogue for the "create agent" picker.
router.get('/roles', async (_req: AuthRequest, res) => {
  res.json(
    AGENT_ROLE_PRESETS.map((r) => ({ id: r.id, label: r.label, description: r.description, defaultName: r.defaultName }))
  );
});

// Copy an agent config into tenant_settings (the columns the bot engine reads).
async function syncAgentToSettings(tenantId: string, config: AgentConfig, client?: any) {
  const fields = agentConfigToSettingsFields(config);
  const keys = Object.keys(fields);
  const executor = client || pool;
  // Make sure a settings row exists.
  await executor.query('INSERT INTO tenant_settings (tenant_id) VALUES ($1) ON CONFLICT (tenant_id) DO NOTHING', [tenantId]);
  const sets = keys.map((key, i) => `${key} = $${i + 1}`);
  const values = keys.map((key) => fields[key]);
  values.push(tenantId);
  await executor.query(
    `UPDATE tenant_settings SET ${sets.join(', ')}, updated_at = NOW() WHERE tenant_id = $${keys.length + 1}`,
    values
  );
}

// Existing businesses: turn their current settings into a default active agent.
async function ensureDefaultAgent(tenantId: string) {
  const existing = await pool.query('SELECT id FROM bot_agents WHERE tenant_id = $1 LIMIT 1', [tenantId]);
  if (existing.rows.length > 0) return;
  const settings = (await getTenantSettings(tenantId)) || {};
  const config = agentConfigFromSettings(settings);
  await pool.query(
    `INSERT INTO bot_agents (tenant_id, name, role, is_active, config)
     VALUES ($1, $2, 'sales', TRUE, $3)`,
    [tenantId, 'Sales Assistant', JSON.stringify(config)]
  );
}

router.get('/', async (req: AuthRequest, res) => {
  try {
    const tenantId = (req as any).tenantId;
    await ensureDefaultAgent(tenantId);
    const result = await pool.query(
      'SELECT * FROM bot_agents WHERE tenant_id = $1 ORDER BY is_active DESC, created_at ASC',
      [tenantId]
    );
    res.json(result.rows);
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

const agentSchema = z.object({
  name: z.string().trim().min(1, 'Name is required').max(100),
  role: z.string().trim().max(40).optional(),
  config: z.object({}).passthrough().optional(),
  activate: z.boolean().optional(),
});

async function createAgent(tenantId: string, name: string, role: string, config: AgentConfig, activate: boolean) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    if (activate) {
      await client.query('UPDATE bot_agents SET is_active = FALSE, updated_at = NOW() WHERE tenant_id = $1 AND is_active = TRUE', [tenantId]);
    }
    const result = await client.query(
      `INSERT INTO bot_agents (tenant_id, name, role, is_active, config)
       VALUES ($1, $2, $3, $4, $5) RETURNING *`,
      [tenantId, name, role, activate, JSON.stringify(config)]
    );
    if (activate) await syncAgentToSettings(tenantId, config, client);
    await client.query('COMMIT');
    return result.rows[0];
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

// Create from a role preset (the "+" picker in the Assistant studio).
const presetSchema = z.object({ preset: z.string().trim().min(1).max(40) });
router.post('/from-preset', requireRole('admin', 'sales_manager'), requireActiveSubscription, async (req: AuthRequest, res) => {
  const parsed = parseBody(presetSchema, req.body);
  if (!parsed.ok) return res.status(400).json({ error: parsed.error });
  const preset = agentRoleById(parsed.data.preset);
  if (!preset) return res.status(400).json({ error: 'Unknown agent role.' });
  try {
    const tenantId = (req as any).tenantId;
    const count = await pool.query('SELECT COUNT(*)::int AS c FROM bot_agents WHERE tenant_id = $1', [tenantId]);
    const isFirst = (count.rows[0]?.c || 0) === 0;
    const agent = await createAgent(tenantId, preset.defaultName, preset.id, normalizeAgentConfig(preset.config), isFirst);
    await auditLog({ tenantId, userId: req.user!.id, action: 'agent.created', entityType: 'bot_agent', entityId: agent.id, details: { role: preset.id } });
    res.status(201).json(agent);
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// Create a fully custom agent.
router.post('/', requireRole('admin', 'sales_manager'), requireActiveSubscription, async (req: AuthRequest, res) => {
  const parsed = parseBody(agentSchema, req.body);
  if (!parsed.ok) return res.status(400).json({ error: parsed.error });
  try {
    const tenantId = (req as any).tenantId;
    const role = agentRoleById(parsed.data.role || 'custom')?.id || 'custom';
    const config = normalizeAgentConfig(parsed.data.config || {});
    const agent = await createAgent(tenantId, parsed.data.name, role, config, Boolean(parsed.data.activate));
    await auditLog({ tenantId, userId: req.user!.id, action: 'agent.created', entityType: 'bot_agent', entityId: agent.id, details: { role } });
    res.status(201).json(agent);
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

router.put('/:id', requireRole('admin', 'sales_manager'), async (req: AuthRequest, res) => {
  const id = String(req.params.id);
  if (!isUuid(id)) return res.status(404).json({ error: 'Agent not found' });
  const parsed = parseBody(agentSchema, req.body);
  if (!parsed.ok) return res.status(400).json({ error: parsed.error });
  try {
    const tenantId = (req as any).tenantId;
    const role = agentRoleById(parsed.data.role || 'custom')?.id || 'custom';
    const config = normalizeAgentConfig(parsed.data.config || {});

    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const current = await client.query('SELECT * FROM bot_agents WHERE id = $1 AND tenant_id = $2', [id, tenantId]);
      if (current.rows.length === 0) {
        await client.query('ROLLBACK');
        return res.status(404).json({ error: 'Agent not found' });
      }
      const result = await client.query(
        `UPDATE bot_agents SET name = $1, role = $2, config = $3, updated_at = NOW()
         WHERE id = $4 AND tenant_id = $5 RETURNING *`,
        [parsed.data.name, role, JSON.stringify(config), id, tenantId]
      );
      // Editing the live agent updates the bot immediately.
      if (current.rows[0].is_active) await syncAgentToSettings(tenantId, config, client);
      await client.query('COMMIT');
      await auditLog({ tenantId, userId: req.user!.id, action: 'agent.updated', entityType: 'bot_agent', entityId: id });
      return res.json(result.rows[0]);
    } catch (err) {
      await client.query('ROLLBACK').catch(() => {});
      throw err;
    } finally {
      client.release();
    }
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// Make an agent the live assistant.
router.post('/:id/activate', requireRole('admin', 'sales_manager'), async (req: AuthRequest, res) => {
  const id = String(req.params.id);
  if (!isUuid(id)) return res.status(404).json({ error: 'Agent not found' });
  try {
    const tenantId = (req as any).tenantId;
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const found = await client.query('SELECT * FROM bot_agents WHERE id = $1 AND tenant_id = $2', [id, tenantId]);
      if (found.rows.length === 0) {
        await client.query('ROLLBACK');
        return res.status(404).json({ error: 'Agent not found' });
      }
      await client.query('UPDATE bot_agents SET is_active = FALSE, updated_at = NOW() WHERE tenant_id = $1 AND is_active = TRUE', [tenantId]);
      const result = await client.query(
        'UPDATE bot_agents SET is_active = TRUE, updated_at = NOW() WHERE id = $1 AND tenant_id = $2 RETURNING *',
        [id, tenantId]
      );
      await syncAgentToSettings(tenantId, normalizeAgentConfig(found.rows[0].config || {}), client);
      await client.query('COMMIT');
      await auditLog({ tenantId, userId: req.user!.id, action: 'agent.activated', entityType: 'bot_agent', entityId: id });
      return res.json(result.rows[0]);
    } catch (err) {
      await client.query('ROLLBACK').catch(() => {});
      throw err;
    } finally {
      client.release();
    }
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

router.delete('/:id', requireRole('admin'), async (req: AuthRequest, res) => {
  const id = String(req.params.id);
  if (!isUuid(id)) return res.status(404).json({ error: 'Agent not found' });
  try {
    const tenantId = (req as any).tenantId;
    const found = await pool.query('SELECT * FROM bot_agents WHERE id = $1 AND tenant_id = $2', [id, tenantId]);
    if (found.rows.length === 0) return res.status(404).json({ error: 'Agent not found' });
    if (found.rows[0].is_active) {
      return res.status(400).json({ error: 'This is the live agent. Activate another agent first, then delete this one.' });
    }
    await pool.query('DELETE FROM bot_agents WHERE id = $1 AND tenant_id = $2', [id, tenantId]);
    await auditLog({ tenantId, userId: req.user!.id, action: 'agent.deleted', entityType: 'bot_agent', entityId: id });
    res.json({ message: 'Agent deleted' });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// ---------- Stage 2: agent tool allow-list, test bench, runs, handovers ----------

// Catalogue of every tool the runtime knows about (default-deny: enabled=false).
router.get('/tools/catalogue', async (req: AuthRequest, res) => {
  try {
    const base = toolCatalogue();
    let extra: any[] = [];
    try {
      const { listAgentIntegrationToolOptions } = await import('../services/integration-engine/agent-tools');
      const options = await listAgentIntegrationToolOptions(getIntegrationService().repo, (req as any).tenantId, null);
      extra = options.map((t) => ({
        name: t.name,
        description: t.description,
        sideEffect: t.sideEffect,
        parameters: t.parameters,
        kind: 'integration',
        enabled: Boolean(t.enabled),
      }));
    } catch {
      extra = [];
    }
    res.json({ tools: [...base, ...extra] });
  } catch {
    res.json({ tools: toolCatalogue() });
  }
});

// Tools for one agent with their enabled flag.
router.get('/:id/tools', async (req: AuthRequest, res) => {
  const id = String(req.params.id);
  if (!isUuid(id)) return res.status(404).json({ error: 'Agent not found' });
  try {
    const tenantId = (req as any).tenantId;
    const found = await pool.query('SELECT id FROM bot_agents WHERE id = $1 AND tenant_id = $2', [id, tenantId]);
    if (found.rows.length === 0) return res.status(404).json({ error: 'Agent not found' });
    const base = await getAgentTools(tenantId, id);
    let extra: any[] = [];
    try {
      const { listAgentIntegrationToolOptions } = await import('../services/integration-engine/agent-tools');
      const options = await listAgentIntegrationToolOptions(getIntegrationService().repo, tenantId, id);
      extra = options.map((t) => ({
        name: t.name,
        description: t.description,
        sideEffect: t.sideEffect,
        parameters: t.parameters,
        enabled: Boolean(t.enabled),
        config: {},
        integration: { provider: t.provider, action: t.action, tool_name: t.tool_name, available: Boolean(t.available), requires_approval: Boolean(t.requires_approval) },
      }));
    } catch {
      // engine not migrated; static tools only
    }
    res.json({ tools: [...base, ...extra] });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

const toolsSchema = z.object({
  tools: z
    .array(
      z.object({
        name: z.string().trim().min(1).max(80),
        enabled: z.boolean(),
        config: z.record(z.any()).optional(),
      })
    )
    .max(40),
});

router.put('/:id/tools', requireRole('admin', 'sales_manager'), async (req: AuthRequest, res) => {
  const id = String(req.params.id);
  if (!isUuid(id)) return res.status(404).json({ error: 'Agent not found' });
  const parsed = parseBody(toolsSchema, req.body);
  if (!parsed.ok) return res.status(400).json({ error: parsed.error });
  try {
    const tenantId = (req as any).tenantId;
    const found = await pool.query('SELECT id FROM bot_agents WHERE id = $1 AND tenant_id = $2', [id, tenantId]);
    if (found.rows.length === 0) return res.status(404).json({ error: 'Agent not found' });
    const known = new Set(toolCatalogue().map((t) => t.name));
    let intNames: Set<string> | null = null;
    try {
      const { listAgentIntegrationToolOptions } = await import('../services/integration-engine/agent-tools');
      const options = await listAgentIntegrationToolOptions(getIntegrationService().repo, tenantId, id);
      intNames = new Set(options.map((t) => t.name));
    } catch {
      intNames = null;
    }
    for (const tool of parsed.data.tools) {
      if (!known.has(tool.name) && !(intNames && intNames.has(tool.name))) {
        return res.status(400).json({ error: `Unknown tool: ${tool.name}. Tools must come from the catalogue.` });
      }
      if (tool.name.startsWith('integration:')) {
        // Integration tool: map to an integration permission grant.
        const parsedKey = parseIntegrationToolKey(tool.name);
        if (!parsedKey) return res.status(400).json({ error: `Unknown tool: ${tool.name}.` });
        try {
          await upsertAgentIntegrationPermission(getIntegrationService().repo, {
            tenantId,
            agentId: id,
            provider: parsedKey.provider,
            action: parsedKey.action,
            enabled: tool.enabled,
            requireApproval: Boolean((tool.config as any)?.require_approval),
            createdBy: req.user!.id,
          });
        } catch (err: any) {
          if (err instanceof ValidationError) return res.status(400).json({ error: err.message });
          throw err;
        }
        continue;
      }
      await pool.query(
        `INSERT INTO agent_tools (tenant_id, agent_id, tool_name, enabled, config, updated_at)
         VALUES ($1, $2, $3, $4, $5, NOW())
         ON CONFLICT (agent_id, tool_name) DO UPDATE SET
           enabled = EXCLUDED.enabled, config = EXCLUDED.config, updated_at = NOW()`,
        [tenantId, id, tool.name, tool.enabled, JSON.stringify(tool.config || {})]
      );
    }
    await auditLog({
      tenantId,
      userId: req.user!.id,
      action: 'agent.tools_updated',
      entityType: 'bot_agent',
      entityId: id,
      details: { enabled: parsed.data.tools.filter((t) => t.enabled).map((t) => t.name) },
    });
    res.json({ tools: await getAgentTools(tenantId, id) });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// Test bench: run the agent against one message (still logs a run and every
// tool action so a test is always auditable).
const testSchema = z.object({
  message: z.string().trim().min(1, 'Message is required').max(4000),
  leadId: z.string().uuid().nullable().optional(),
});

router.post('/:id/test', requireRole('admin', 'sales_manager'), async (req: AuthRequest, res) => {
  const id = String(req.params.id);
  if (!isUuid(id)) return res.status(404).json({ error: 'Agent not found' });
  const parsed = parseBody(testSchema, req.body);
  if (!parsed.ok) return res.status(400).json({ error: parsed.error });
  try {
    const tenantId = (req as any).tenantId;
    const found = await pool.query('SELECT id FROM bot_agents WHERE id = $1 AND tenant_id = $2', [id, tenantId]);
    if (found.rows.length === 0) return res.status(404).json({ error: 'Agent not found' });
    let leadId: string | null = null;
    if (parsed.data.leadId) {
      const lead = await pool.query('SELECT id FROM leads WHERE id = $1 AND tenant_id = $2', [parsed.data.leadId, tenantId]);
      if (lead.rows.length === 0) return res.status(404).json({ error: 'Lead not found' });
      leadId = parsed.data.leadId;
    }
    const result = await runAgent({ tenantId, agentId: id, message: parsed.data.message, leadId, trigger: 'test', testMode: true });
    res.json(result);
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

router.get('/runs/recent', async (req: AuthRequest, res) => {
  try {
    const tenantId = (req as any).tenantId;
    const rawLimit = Number.parseInt(String(req.query.limit ?? '25'), 10);
    const limit = Number.isFinite(rawLimit) ? Math.min(Math.max(rawLimit, 1), 100) : 25;
    const runs = await pool.query(
      `SELECT r.*, a.name AS agent_name
       FROM agent_runs r JOIN bot_agents a ON a.id = r.agent_id AND a.tenant_id = r.tenant_id
       WHERE r.tenant_id = $1 ORDER BY r.created_at DESC LIMIT $2`,
      [tenantId, limit]
    );
    res.json({ runs: runs.rows });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

router.get('/runs/:runId', async (req: AuthRequest, res) => {
  const runId = String(req.params.runId);
  if (!isUuid(runId)) return res.status(404).json({ error: 'Run not found' });
  try {
    const tenantId = (req as any).tenantId;
    const run = await pool.query(
      `SELECT r.*, a.name AS agent_name
       FROM agent_runs r JOIN bot_agents a ON a.id = r.agent_id AND a.tenant_id = r.tenant_id
       WHERE r.id = $1 AND r.tenant_id = $2`,
      [runId, tenantId]
    );
    if (run.rows.length === 0) return res.status(404).json({ error: 'Run not found' });
    const actions = await pool.query('SELECT * FROM agent_actions WHERE run_id = $1 AND tenant_id = $2 ORDER BY created_at', [
      runId,
      tenantId,
    ]);
    res.json({ run: run.rows[0], actions: actions.rows });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

router.get('/handovers', async (req: AuthRequest, res) => {
  try {
    const tenantId = (req as any).tenantId;
    const status = String(req.query.status || 'open');
    const filter = ['open', 'resolved', 'all'].includes(status) ? status : 'open';
    const rows = await pool.query(
      `SELECT h.*, l.full_name AS lead_name, l.phone AS lead_phone,
              (SELECT content FROM messages m WHERE m.conversation_id = h.conversation_id AND m.tenant_id = h.tenant_id ORDER BY m.created_at DESC LIMIT 1) AS last_message
       FROM handover_requests h
       LEFT JOIN leads l ON l.id = h.lead_id AND l.tenant_id = h.tenant_id
       WHERE h.tenant_id = $1 AND ($2 = 'all' OR h.status = $2)
       ORDER BY h.created_at DESC LIMIT 100`,
      [tenantId, filter]
    );
    res.json({ handovers: rows.rows });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

router.post('/handovers', requireRole('admin', 'sales_manager'), async (req: AuthRequest, res) => {
  try {
    const tenantId = (req as any).tenantId;
    const conversationId = typeof req.body?.conversationId === 'string' && isUuid(req.body.conversationId) ? req.body.conversationId : null;
    const reason = String(req.body?.reason || 'Requested by team member').trim().slice(0, 1000) || 'Requested by team member';
    let leadId: string | null = null;
    if (conversationId) {
      const conv = await pool.query('SELECT lead_id FROM conversations WHERE id = $1 AND tenant_id = $2', [conversationId, tenantId]);
      if (conv.rows.length === 0) return res.status(404).json({ error: 'Conversation not found' });
      leadId = conv.rows[0].lead_id || null;
    }
    const result = await createHandover({ tenantId, leadId, conversationId, reason, requestedBy: 'human' });
    await auditLog({ tenantId, userId: req.user!.id, action: 'handover.created', entityType: 'handover_request', entityId: result.handover_id });
    res.status(201).json(result);
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

router.post('/handovers/:handoverId/resolve', requireRole('admin', 'sales_manager'), async (req: AuthRequest, res) => {
  const handoverId = String(req.params.handoverId);
  if (!isUuid(handoverId)) return res.status(404).json({ error: 'Handover not found' });
  try {
    const tenantId = (req as any).tenantId;
    const found = await pool.query('SELECT * FROM handover_requests WHERE id = $1 AND tenant_id = $2', [handoverId, tenantId]);
    if (found.rows.length === 0) return res.status(404).json({ error: 'Handover not found' });
    if (found.rows[0].status === 'resolved') return res.json({ handover: found.rows[0] });
    const note = typeof req.body?.note === 'string' ? req.body.note.trim().slice(0, 1000) : null;
    const updated = await pool.query(
      `UPDATE handover_requests SET status = 'resolved', resolved_by = $1, resolved_at = NOW(), resolution_note = $2
       WHERE id = $3 AND tenant_id = $4 RETURNING *`,
      [req.user!.id, note, handoverId, tenantId]
    );
    // Hand the conversation back to the assistant only if the team asks for it.
    if (req.body?.reopen === true && found.rows[0].conversation_id) {
      await pool.query("UPDATE conversations SET status = 'bot', updated_at = NOW() WHERE id = $1 AND tenant_id = $2 AND status = 'human'", [
        found.rows[0].conversation_id,
        tenantId,
      ]);
    }
    await auditLog({ tenantId, userId: req.user!.id, action: 'handover.resolved', entityType: 'handover_request', entityId: handoverId, details: { reopen: req.body?.reopen === true } });
    res.json({ handover: updated.rows[0] });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

export default router;
