import { Router, Request, Response } from 'express';
import pool from '../db/connection';
import { authenticate, requireRole } from '../middleware/auth';

const router = Router();

router.use(authenticate);
router.use(requireRole('super_admin'));

// Platform summary across all tenants.
router.get('/summary', async (_req: Request, res: Response) => {
  try {
    const tenants = await pool.query(`SELECT COUNT(*)::int AS total, COUNT(*) FILTER (WHERE status='active')::int AS active, COUNT(*) FILTER (WHERE status='suspended')::int AS suspended, COUNT(*) FILTER (WHERE status='trial')::int AS trial FROM tenants`);
    const users = await pool.query(`SELECT COUNT(*)::int AS total, COUNT(*) FILTER (WHERE role='super_admin')::int AS super_admins FROM users`);
    const ai = await pool.query(`SELECT COUNT(*)::int AS calls, COALESCE(SUM(cost_usd),0)::numeric AS cost FROM ai_usage_events WHERE created_at >= date_trunc('month', NOW())`);
    const leads = await pool.query(`SELECT COUNT(*)::int AS total FROM leads`);
    res.json({
      tenants: tenants.rows[0],
      users: users.rows[0],
      ai: { calls: ai.rows[0].calls, cost_usd: Number(ai.rows[0].cost) },
      leads: leads.rows[0].total,
    });
  } catch (err: any) {
    res.status(500).json({ error: err.message || 'Failed to load summary' });
  }
});

// List all tenants with basic counts and monthly AI usage.
router.get('/tenants', async (_req: Request, res: Response) => {
  try {
    const result = await pool.query(`
      SELECT t.id, t.name, t.slug, t.status, t.created_at,
        (SELECT COUNT(*)::int FROM users u WHERE u.tenant_id = t.id) AS users_count,
        (SELECT COUNT(*)::int FROM leads l WHERE l.tenant_id = t.id) AS leads_count,
        (SELECT COUNT(*)::int FROM ai_usage_events e WHERE e.tenant_id = t.id AND e.created_at >= date_trunc('month', NOW())) AS ai_calls_month,
        (SELECT COALESCE(SUM(cost_usd),0) FROM ai_usage_events e WHERE e.tenant_id = t.id AND e.created_at >= date_trunc('month', NOW())) AS ai_cost_month
      FROM tenants t
      ORDER BY t.created_at DESC
    `);
    res.json({ tenants: result.rows });
  } catch (err: any) {
    res.status(500).json({ error: err.message || 'Failed to load tenants' });
  }
});

// Single tenant detail.
router.get('/tenants/:id', async (req: Request, res: Response) => {
  try {
    const id = req.params.id;
    const t = await pool.query(`SELECT * FROM tenants WHERE id = $1`, [id]);
    if (!t.rows[0]) return res.status(404).json({ error: 'Tenant not found' });
    const users = await pool.query(`SELECT id, email, first_name, last_name, role, is_active, created_at FROM users WHERE tenant_id = $1 ORDER BY created_at DESC`, [id]);
    const usage = await pool.query(`SELECT provider, model, COUNT(*)::int AS calls, COALESCE(SUM(cost_usd),0) AS cost, COALESCE(AVG(latency_ms),0) AS avg_latency FROM ai_usage_events WHERE tenant_id = $1 AND created_at >= date_trunc('month', NOW()) GROUP BY provider, model ORDER BY calls DESC`, [id]);
    res.json({ tenant: t.rows[0], users: users.rows, usage: usage.rows });
  } catch (err: any) {
    res.status(500).json({ error: err.message || 'Failed to load tenant' });
  }
});

// Suspend / activate a tenant.
router.patch('/tenants/:id/status', async (req: Request, res: Response) => {
  try {
    const id = req.params.id;
    const { status } = req.body || {};
    if (!['active', 'suspended', 'trial', 'cancelled'].includes(status)) {
      return res.status(400).json({ error: 'Invalid status' });
    }
    await pool.query(`UPDATE tenants SET status = $1, updated_at = NOW() WHERE id = $2`, [status, id]);
    res.json({ ok: true });
  } catch (err: any) {
    res.status(500).json({ error: err.message || 'Failed to update status' });
  }
});

export default router;
