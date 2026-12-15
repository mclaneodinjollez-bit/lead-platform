import { Router } from 'express';
import { z } from 'zod';
import { AuthRequest, authenticate, tenantScope, requireTenant, requireRole, requireActiveSubscription } from '../middleware/auth';
import pool from '../db/connection';
import auditLog from '../utils/audit';
import { isUuid, parseBody } from '../utils/validation';
import { getTenantSettings } from '../services/tenant-settings';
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

export default router;
