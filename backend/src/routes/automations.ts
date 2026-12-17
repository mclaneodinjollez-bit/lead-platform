import { Router } from 'express';
import { z } from 'zod';
import { AuthRequest, authenticate, tenantScope, requireTenant, requireRole, requireActiveSubscription } from '../middleware/auth';
import pool from '../db/connection';
import auditLog from '../utils/audit';
import { isUuid, parseBody } from '../utils/validation';
import {
  ALLOWED_EVENT_TYPES,
  processWorkflowRun,
  processDueWorkflowRuns,
  triggerManualRun,
  validateWorkflowDefinition,
  WORKFLOW_TEMPLATES,
} from '../services/automation';
import { requireEntitlement } from '../services/entitlements';

const router = Router();
router.use(authenticate);
router.use(tenantScope);
router.use(requireTenant);

const TRIGGER_TYPES = ALLOWED_EVENT_TYPES;

function shapeWorkflow(row: any) {
  return {
    ...row,
    step_count: Array.isArray(row?.definition?.steps) ? row.definition.steps.length : 0,
  };
}

// List workflows with recent run counts.
router.get('/', async (req: AuthRequest, res) => {
  try {
    const tenantId = (req as any).tenantId;
    const wf = await pool.query(
      `SELECT w.*,
              (SELECT COUNT(*)::int FROM workflow_runs r WHERE r.workflow_id = w.id AND r.tenant_id = w.tenant_id) AS total_runs,
              (SELECT COUNT(*)::int FROM workflow_runs r WHERE r.workflow_id = w.id AND r.tenant_id = w.tenant_id AND r.status = 'failed') AS failed_runs,
              (SELECT MAX(r.created_at) FROM workflow_runs r WHERE r.workflow_id = w.id AND r.tenant_id = w.tenant_id) AS last_run_at
       FROM workflows w WHERE w.tenant_id = $1 ORDER BY w.updated_at DESC`,
      [tenantId]
    );
    res.json({
      workflows: wf.rows.map(shapeWorkflow),
      templates: WORKFLOW_TEMPLATES,
      triggers: TRIGGER_TYPES,
    });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

router.get('/templates', (_req: AuthRequest, res) => {
  res.json({ templates: WORKFLOW_TEMPLATES });
});

const workflowSchema = z.object({
  name: z.string().trim().min(1, 'Name is required').max(150),
  description: z.string().trim().max(1000).nullable().optional(),
  status: z.enum(['draft', 'active', 'paused']).optional(),
  trigger_type: z.string().trim().max(40).optional(),
  trigger_config: z.record(z.any()).optional(),
  definition: z.any(),
});

router.post('/', requireRole('admin', 'sales_manager'), requireActiveSubscription, requireEntitlement('workflows'), async (req: AuthRequest, res) => {
  const parsed = parseBody(workflowSchema, req.body);
  if (!parsed.ok) return res.status(400).json({ error: parsed.error });
  try {
    const d = parsed.data;
    const trigger = d.trigger_type || 'manual';
    if (!TRIGGER_TYPES.includes(trigger)) return res.status(400).json({ error: 'Unsupported trigger type.' });
    let definition;
    try {
      definition = validateWorkflowDefinition(d.definition);
    } catch (err: any) {
      return res.status(400).json({ error: err.message });
    }
    const tenantId = (req as any).tenantId;
    const result = await pool.query(
      `INSERT INTO workflows (tenant_id, name, description, status, trigger_type, trigger_config, definition, created_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING *`,
      [
        tenantId,
        d.name,
        d.description || null,
        d.status || 'draft',
        trigger,
        JSON.stringify(d.trigger_config || {}),
        JSON.stringify(definition),
        req.user!.id,
      ]
    );
    await auditLog({
      tenantId,
      userId: req.user!.id,
      action: 'workflow.created',
      entityType: 'workflow',
      entityId: result.rows[0].id,
      details: { trigger_type: trigger, steps: definition.steps.length, status: result.rows[0].status },
    });
    res.status(201).json(shapeWorkflow(result.rows[0]));
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

router.put('/:id', requireRole('admin', 'sales_manager'), async (req: AuthRequest, res) => {
  const id = String(req.params.id);
  if (!isUuid(id)) return res.status(404).json({ error: 'Workflow not found' });
  const parsed = parseBody(workflowSchema, req.body);
  if (!parsed.ok) return res.status(400).json({ error: parsed.error });
  try {
    const d = parsed.data;
    const trigger = d.trigger_type || 'manual';
    if (!TRIGGER_TYPES.includes(trigger)) return res.status(400).json({ error: 'Unsupported trigger type.' });
    let definition;
    try {
      definition = validateWorkflowDefinition(d.definition);
    } catch (err: any) {
      return res.status(400).json({ error: err.message });
    }
    const tenantId = (req as any).tenantId;
    const result = await pool.query(
      `UPDATE workflows
       SET name = $1, description = $2, status = COALESCE($3, status), trigger_type = $4, trigger_config = $5,
           definition = $6, version = version + 1, updated_at = NOW()
       WHERE id = $7 AND tenant_id = $8 RETURNING *`,
      [
        d.name,
        d.description || null,
        d.status || null,
        trigger,
        JSON.stringify(d.trigger_config || {}),
        JSON.stringify(definition),
        id,
        tenantId,
      ]
    );
    if (result.rows.length === 0) return res.status(404).json({ error: 'Workflow not found' });
    await auditLog({
      tenantId,
      userId: req.user!.id,
      action: 'workflow.updated',
      entityType: 'workflow',
      entityId: id,
      details: { trigger_type: trigger, steps: definition.steps.length, status: result.rows[0].status },
    });
    res.json(shapeWorkflow(result.rows[0]));
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

router.post('/:id/status', requireRole('admin', 'sales_manager'), requireActiveSubscription, async (req: AuthRequest, res) => {
  const id = String(req.params.id);
  if (!isUuid(id)) return res.status(404).json({ error: 'Workflow not found' });
  const status = String(req.body?.status || '');
  if (!['draft', 'active', 'paused'].includes(status)) {
    return res.status(400).json({ error: 'Status must be draft, active or paused.' });
  }
  try {
    const tenantId = (req as any).tenantId;
    const result = await pool.query(
      'UPDATE workflows SET status = $1, updated_at = NOW() WHERE id = $2 AND tenant_id = $3 RETURNING *',
      [status, id, tenantId]
    );
    if (result.rows.length === 0) return res.status(404).json({ error: 'Workflow not found' });
    await auditLog({ tenantId, userId: req.user!.id, action: `workflow.${status}`, entityType: 'workflow', entityId: id });
    res.json(shapeWorkflow(result.rows[0]));
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

router.delete('/:id', requireRole('admin', 'sales_manager'), async (req: AuthRequest, res) => {
  const id = String(req.params.id);
  if (!isUuid(id)) return res.status(404).json({ error: 'Workflow not found' });
  try {
    const tenantId = (req as any).tenantId;
    const result = await pool.query('DELETE FROM workflows WHERE id = $1 AND tenant_id = $2 RETURNING id, name', [id, tenantId]);
    if (result.rows.length === 0) return res.status(404).json({ error: 'Workflow not found' });
    await auditLog({ tenantId, userId: req.user!.id, action: 'workflow.deleted', entityType: 'workflow', entityId: id });
    res.json({ message: 'Workflow deleted' });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// Manual test run (works even while the workflow is a draft).
router.post('/:id/run', requireRole('admin', 'sales_manager'), async (req: AuthRequest, res) => {
  const id = String(req.params.id);
  if (!isUuid(id)) return res.status(404).json({ error: 'Workflow not found' });
  try {
    const tenantId = (req as any).tenantId;
    const wf = await pool.query('SELECT id, definition FROM workflows WHERE id = $1 AND tenant_id = $2', [id, tenantId]);
    if (wf.rows.length === 0) return res.status(404).json({ error: 'Workflow not found' });
    const leadId = typeof req.body?.leadId === 'string' && isUuid(req.body.leadId) ? req.body.leadId : null;
    if (leadId) {
      const lead = await pool.query('SELECT id FROM leads WHERE id = $1 AND tenant_id = $2', [leadId, tenantId]);
      if (lead.rows.length === 0) return res.status(404).json({ error: 'Lead not found' });
    }
    const runId = await triggerManualRun(tenantId, id, {
      leadId,
      message: typeof req.body?.message === 'string' ? req.body.message.slice(0, 2000) : '',
      manual: true,
    });
    if (!runId) return res.status(404).json({ error: 'Workflow not found' });
    const run = await pool.query('SELECT * FROM workflow_runs WHERE id = $1 AND tenant_id = $2', [runId, tenantId]);
    const steps = await pool.query('SELECT * FROM workflow_steps WHERE run_id = $1 AND tenant_id = $2 ORDER BY step_index', [
      runId,
      tenantId,
    ]);
    await auditLog({ tenantId, userId: req.user!.id, action: 'workflow.manual_run', entityType: 'workflow_run', entityId: runId, details: { workflowId: id } });
    res.json({ run: run.rows[0], steps: steps.rows });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

router.get('/runs/recent', async (req: AuthRequest, res) => {
  try {
    const tenantId = (req as any).tenantId;
    const limitRaw = Number.parseInt(String(req.query.limit ?? '30'), 10);
    const limit = Number.isFinite(limitRaw) ? Math.min(Math.max(limitRaw, 1), 100) : 30;
    const runs = await pool.query(
      `SELECT r.*, w.name AS workflow_name
       FROM workflow_runs r JOIN workflows w ON w.id = r.workflow_id AND w.tenant_id = r.tenant_id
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
      `SELECT r.*, w.name AS workflow_name, w.definition
       FROM workflow_runs r JOIN workflows w ON w.id = r.workflow_id AND w.tenant_id = r.tenant_id
       WHERE r.id = $1 AND r.tenant_id = $2`,
      [runId, tenantId]
    );
    if (run.rows.length === 0) return res.status(404).json({ error: 'Run not found' });
    const steps = await pool.query('SELECT * FROM workflow_steps WHERE run_id = $1 AND tenant_id = $2 ORDER BY step_index', [
      runId,
      tenantId,
    ]);
    res.json({ run: run.rows[0], steps: steps.rows });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// Process all due workflow runs now (also available through /api/cron/worker).
router.post('/process-due', requireRole('admin', 'sales_manager'), async (req: AuthRequest, res) => {
  try {
    const tenantId = (req as any).tenantId;
    const due = await pool.query(
      `SELECT id FROM workflow_runs
       WHERE tenant_id = $1 AND (
         (status = 'queued' AND scheduled_at <= NOW())
         OR (status = 'waiting' AND scheduled_at <= NOW())
         OR (status = 'running' AND locked_until IS NOT NULL AND locked_until < NOW())
       ) ORDER BY scheduled_at LIMIT 20`,
      [tenantId]
    );
    for (const row of due.rows) await processWorkflowRun(row.id).catch(() => {});
    res.json({ ok: true, processed: due.rows.length });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

void processDueWorkflowRuns;

export default router;
