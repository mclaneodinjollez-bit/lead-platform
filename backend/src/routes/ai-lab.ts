import { Router } from 'express';
import { z } from 'zod';
import { AuthRequest, authenticate, tenantScope, requireTenant, requireRole } from '../middleware/auth';
import pool from '../db/connection';
import auditLog from '../utils/audit';
import { isUuid, parseBody } from '../utils/validation';
import { evalSummary, normalizeRubric, runEvalCase } from '../services/eval-lab';

const router = Router();
router.use(authenticate);
router.use(tenantScope);
router.use(requireTenant);

router.get('/', async (req: AuthRequest, res) => {
  try {
    const tenantId = (req as any).tenantId;
    const [cases, summary, recent] = await Promise.all([
      pool.query(
        `SELECT c.*,
                (SELECT COUNT(*)::int FROM eval_runs r WHERE r.case_id = c.id AND r.tenant_id = c.tenant_id) AS runs,
                (SELECT MAX(score) FROM eval_runs r WHERE r.case_id = c.id AND r.tenant_id = c.tenant_id) AS best_score
         FROM eval_cases c WHERE c.tenant_id = $1 ORDER BY c.created_at DESC LIMIT 100`,
        [tenantId]
      ),
      evalSummary(tenantId),
      pool.query(
        `SELECT r.*, c.name AS case_name
         FROM eval_runs r JOIN eval_cases c ON c.id = r.case_id AND c.tenant_id = r.tenant_id
         WHERE r.tenant_id = $1 ORDER BY r.created_at DESC LIMIT 30`,
        [tenantId]
      ),
    ]);
    res.json({ cases: cases.rows, summary, recent_runs: recent.rows });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

const caseSchema = z.object({
  name: z.string().trim().min(1, 'Name is required').max(150),
  input: z.string().trim().min(1, 'Input is required').max(4000),
  expected: z.string().trim().max(1000).nullable().optional(),
  rubric: z.record(z.any()).optional(),
  agent_id: z.string().uuid().nullable().optional(),
});

router.post('/', requireRole('admin', 'sales_manager'), async (req: AuthRequest, res) => {
  const parsed = parseBody(caseSchema, req.body);
  if (!parsed.ok) return res.status(400).json({ error: parsed.error });
  try {
    const tenantId = (req as any).tenantId;
    const d = parsed.data;
    if (d.agent_id) {
      const agent = await pool.query('SELECT id FROM bot_agents WHERE id = $1 AND tenant_id = $2', [d.agent_id, tenantId]);
      if (agent.rows.length === 0) return res.status(404).json({ error: 'Agent not found' });
    }
    const result = await pool.query(
      `INSERT INTO eval_cases (tenant_id, name, input, expected, rubric, agent_id)
       VALUES ($1, $2, $3, $4, $5, $6) RETURNING *`,
      [tenantId, d.name, d.input, d.expected || null, JSON.stringify(normalizeRubric(d.rubric)), d.agent_id || null]
    );
    await auditLog({ tenantId, userId: req.user!.id, action: 'eval_case.created', entityType: 'eval_case', entityId: result.rows[0].id });
    res.status(201).json(result.rows[0]);
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

router.put('/:id', requireRole('admin', 'sales_manager'), async (req: AuthRequest, res) => {
  const id = String(req.params.id);
  if (!isUuid(id)) return res.status(404).json({ error: 'Eval case not found' });
  const parsed = parseBody(caseSchema, req.body);
  if (!parsed.ok) return res.status(400).json({ error: parsed.error });
  try {
    const tenantId = (req as any).tenantId;
    const d = parsed.data;
    if (d.agent_id) {
      const agent = await pool.query('SELECT id FROM bot_agents WHERE id = $1 AND tenant_id = $2', [d.agent_id, tenantId]);
      if (agent.rows.length === 0) return res.status(404).json({ error: 'Agent not found' });
    }
    const result = await pool.query(
      `UPDATE eval_cases SET name = $1, input = $2, expected = $3, rubric = $4, agent_id = $5
       WHERE id = $6 AND tenant_id = $7 RETURNING *`,
      [d.name, d.input, d.expected || null, JSON.stringify(normalizeRubric(d.rubric)), d.agent_id || null, id, tenantId]
    );
    if (result.rows.length === 0) return res.status(404).json({ error: 'Eval case not found' });
    res.json(result.rows[0]);
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

router.delete('/:id', requireRole('admin', 'sales_manager'), async (req: AuthRequest, res) => {
  const id = String(req.params.id);
  if (!isUuid(id)) return res.status(404).json({ error: 'Eval case not found' });
  try {
    const tenantId = (req as any).tenantId;
    const result = await pool.query('DELETE FROM eval_cases WHERE id = $1 AND tenant_id = $2 RETURNING id', [id, tenantId]);
    if (result.rows.length === 0) return res.status(404).json({ error: 'Eval case not found' });
    await auditLog({ tenantId, userId: req.user!.id, action: 'eval_case.deleted', entityType: 'eval_case', entityId: id });
    res.json({ message: 'Eval case deleted' });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// Run one case against the workspace's configured AI provider.
router.post('/:id/run', requireRole('admin', 'sales_manager'), async (req: AuthRequest, res) => {
  const id = String(req.params.id);
  if (!isUuid(id)) return res.status(404).json({ error: 'Eval case not found' });
  try {
    const tenantId = (req as any).tenantId;
    const found = await pool.query('SELECT * FROM eval_cases WHERE id = $1 AND tenant_id = $2', [id, tenantId]);
    if (found.rows.length === 0) return res.status(404).json({ error: 'Eval case not found' });
    const run = await runEvalCase(tenantId, found.rows[0]);
    res.json({ run });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

router.get('/runs', async (req: AuthRequest, res) => {
  try {
    const tenantId = (req as any).tenantId;
    const caseId = typeof req.query.caseId === 'string' && isUuid(req.query.caseId) ? req.query.caseId : null;
    const runs = await pool.query(
      `SELECT r.*, c.name AS case_name
       FROM eval_runs r JOIN eval_cases c ON c.id = r.case_id AND c.tenant_id = r.tenant_id
       WHERE r.tenant_id = $1 AND ($2::uuid IS NULL OR r.case_id = $2)
       ORDER BY r.created_at DESC LIMIT 100`,
      [tenantId, caseId]
    );
    res.json({ runs: runs.rows });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

export default router;
