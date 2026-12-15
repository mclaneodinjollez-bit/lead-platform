import { Router } from 'express';
import { AuthRequest, authenticate, tenantScope, requireTenant } from '../middleware/auth';
import pool from '../db/connection';

const router = Router();
router.use(authenticate);
router.use(tenantScope);
router.use(requireTenant);

// Dashboard stats
router.get('/stats', async (req: AuthRequest, res) => {
  try {
    const tenantId = (req as any).tenantId;

    const [
      totalLeads,
      newToday,
      qualified,
      activeProspects,
      followupsDue,
      acquired,
      lost,
      conversionRate,
      whatsappConvs,
      emailActivity,
    ] = await Promise.all([
      pool.query('SELECT COUNT(*) FROM leads WHERE tenant_id = $1', [tenantId]),
      pool.query("SELECT COUNT(*) FROM leads WHERE tenant_id = $1 AND created_at >= CURRENT_DATE", [tenantId]),
      pool.query("SELECT COUNT(*) FROM leads WHERE tenant_id = $1 AND status IN ('qualified','requirements_sent','follow_up','interested','application')", [tenantId]),
      pool.query("SELECT COUNT(*) FROM leads WHERE tenant_id = $1 AND status NOT IN ('acquired','lost','not_interested','unqualified','opted_out')", [tenantId]),
      pool.query("SELECT COUNT(*) FROM follow_ups WHERE tenant_id = $1 AND status = 'pending' AND scheduled_at <= NOW()", [tenantId]),
      pool.query("SELECT COUNT(*) FROM leads WHERE tenant_id = $1 AND status = 'acquired'", [tenantId]),
      pool.query("SELECT COUNT(*) FROM leads WHERE tenant_id = $1 AND status = 'lost'", [tenantId]),
      pool.query("SELECT COUNT(*) FILTER (WHERE status = 'acquired')::float / NULLIF(COUNT(*),0) * 100 as rate FROM leads WHERE tenant_id = $1", [tenantId]),
      pool.query("SELECT COUNT(*) FROM conversations WHERE tenant_id = $1", [tenantId]),
      pool.query("SELECT COUNT(*) FROM email_logs WHERE tenant_id = $1 AND created_at >= CURRENT_DATE", [tenantId]),
    ]);

    // Status distribution
    const statusDist = await pool.query(
      "SELECT status, COUNT(*) as count FROM leads WHERE tenant_id = $1 GROUP BY status",
      [tenantId]
    );

    // Recent activity
    const recentActivity = await pool.query(
      `SELECT la.*, l.full_name, l.phone FROM lead_activities la
       JOIN leads l ON la.lead_id = l.id
       WHERE la.tenant_id = $1 ORDER BY la.created_at DESC LIMIT 20`,
      [tenantId]
    );

    // Leads over time (last 30 days)
    const leadsOverTime = await pool.query(
      `SELECT DATE(created_at) as date, COUNT(*) as count FROM leads
       WHERE tenant_id = $1 AND created_at >= NOW() - INTERVAL '30 days'
       GROUP BY DATE(created_at) ORDER BY date`,
      [tenantId]
    );

    // Sales team performance
    const teamPerf = await pool.query(
      `SELECT u.id, u.first_name, u.last_name, u.role,
              COUNT(l.id) as total_leads,
              COUNT(l.id) FILTER (WHERE l.status = 'acquired') as acquired,
              COUNT(l.id) FILTER (WHERE l.status = 'lost') as lost
       FROM users u LEFT JOIN leads l ON l.assigned_to = u.id AND l.tenant_id = $1
       WHERE u.tenant_id = $1 AND u.role IN ('sales_rep','sales_manager','admin')
       GROUP BY u.id, u.first_name, u.last_name, u.role`,
      [tenantId]
    );

    res.json({
      totalLeads: parseInt(totalLeads.rows[0].count),
      newToday: parseInt(newToday.rows[0].count),
      qualified: parseInt(qualified.rows[0].count),
      activeProspects: parseInt(activeProspects.rows[0].count),
      followupsDue: parseInt(followupsDue.rows[0].count),
      acquired: parseInt(acquired.rows[0].count),
      lost: parseInt(lost.rows[0].count),
      conversionRate: parseFloat(conversionRate.rows[0].rate || '0').toFixed(1),
      whatsappConversations: parseInt(whatsappConvs.rows[0].count),
      emailActivityToday: parseInt(emailActivity.rows[0].count),
      statusDistribution: statusDist.rows,
      recentActivity: recentActivity.rows,
      leadsOverTime: leadsOverTime.rows,
      teamPerformance: teamPerf.rows,
    });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// Follow-up calendar
router.get('/followups', async (req: AuthRequest, res) => {
  try {
    const tenantId = (req as any).tenantId;
    const { from, to } = req.query;

    let where = 'WHERE f.tenant_id = $1';
    const params: any[] = [tenantId];
    let idx = 2;

    if (from) { where += ` AND f.scheduled_at >= $${idx++}`; params.push(from); }
    if (to) { where += ` AND f.scheduled_at <= $${idx++}`; params.push(to); }

    const result = await pool.query(
      `SELECT f.*, l.full_name, l.phone, l.status as lead_status
       FROM follow_ups f JOIN leads l ON f.lead_id = l.id
       ${where} ORDER BY f.scheduled_at ASC`,
      params
    );

    res.json(result.rows);
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

export default router;
