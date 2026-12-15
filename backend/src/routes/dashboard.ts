import { Router } from 'express';
import { z } from 'zod';
import { AuthRequest, authenticate, tenantScope, requireTenant, requireRole } from '../middleware/auth';
import pool from '../db/connection';
import auditLog from '../utils/audit';
import { isUuid, parseBody } from '../utils/validation';
import { scheduleFollowUp } from '../services/followup';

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

    const statusDist = await pool.query(
      "SELECT status, COUNT(*) as count FROM leads WHERE tenant_id = $1 GROUP BY status",
      [tenantId]
    );

    const recentActivity = await pool.query(
      `SELECT la.*, l.full_name, l.phone FROM lead_activities la
       JOIN leads l ON la.lead_id = l.id
       WHERE la.tenant_id = $1 ORDER BY la.created_at DESC LIMIT 20`,
      [tenantId]
    );

    const leadsOverTime = await pool.query(
      `SELECT DATE(created_at) as date, COUNT(*) as count FROM leads
       WHERE tenant_id = $1 AND created_at >= NOW() - INTERVAL '30 days'
       GROUP BY DATE(created_at) ORDER BY date`,
      [tenantId]
    );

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

// Follow-up list / calendar
router.get('/followups', async (req: AuthRequest, res) => {
  try {
    const tenantId = (req as any).tenantId;
    const { from, to, status } = req.query;

    let where = 'WHERE f.tenant_id = $1';
    const params: any[] = [tenantId];
    let idx = 2;

    if (from) { where += ` AND f.scheduled_at >= $${idx++}`; params.push(from); }
    if (to) { where += ` AND f.scheduled_at <= $${idx++}`; params.push(to); }
    if (status) { where += ` AND f.status = $${idx++}`; params.push(status); }

    const result = await pool.query(
      `SELECT f.*, l.full_name, l.phone, l.status as lead_status
       FROM follow_ups f JOIN leads l ON f.lead_id = l.id
       ${where} ORDER BY f.scheduled_at ASC LIMIT 500`,
      params
    );

    res.json(result.rows);
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

const followUpUpdateSchema = z.object({
  scheduled_at: z.string().datetime({ offset: true, message: 'Use a valid date and time' }).optional(),
  channel: z.enum(['whatsapp', 'email', 'sms', 'both']).optional(),
  status: z.enum(['pending', 'cancelled']).optional(),
});

// Reschedule or cancel a follow-up.
router.patch('/followups/:id', requireRole('admin', 'sales_manager', 'sales_rep'), async (req: AuthRequest, res) => {
  const id = String(req.params.id);
  if (!isUuid(id)) return res.status(404).json({ error: 'Follow-up not found' });
  const parsed = parseBody(followUpUpdateSchema, req.body);
  if (!parsed.ok) return res.status(400).json({ error: parsed.error });
  const { scheduled_at, channel, status } = parsed.data;
  if (!scheduled_at && !channel && !status) {
    return res.status(400).json({ error: 'Nothing to update. Choose a new time or cancel.' });
  }

  try {
    const tenantId = (req as any).tenantId;
    const existing = await pool.query(
      'SELECT * FROM follow_ups WHERE id = $1 AND tenant_id = $2',
      [id, tenantId]
    );
    const row = existing.rows[0];
    if (!row) return res.status(404).json({ error: 'Follow-up not found' });
    if (row.status === 'processing') {
      return res.status(409).json({ error: 'This follow-up is being sent right now. Try again in a moment.' });
    }
    if (status === 'cancelled') {
      if (row.status === 'sent') return res.status(400).json({ error: 'This follow-up was already sent.' });
      const updated = await pool.query(
        `UPDATE follow_ups SET status = 'cancelled', locked_until = NULL, updated_at = NOW()
         WHERE id = $1 AND tenant_id = $2 RETURNING *`,
        [id, tenantId]
      );
      return res.json(updated.rows[0]);
    }
    if (scheduled_at) {
      if (row.status === 'sent') {
        return res.status(400).json({ error: 'This follow-up was already sent. Send the requirements again to schedule a new series.' });
      }
      const nextDate = new Date(scheduled_at);
      const updated = await pool.query(
        `UPDATE follow_ups
         SET scheduled_at = $3, channel = COALESCE($4, channel), status = 'pending',
             attempts = 0, error_message = NULL, locked_until = NULL, updated_at = NOW()
         WHERE id = $1 AND tenant_id = $2 RETURNING *`,
        [id, tenantId, nextDate, channel || null]
      );
      await scheduleFollowUp(id, nextDate);
      await auditLog({
        tenantId,
        userId: req.user!.id,
        action: 'followup.rescheduled',
        entityType: 'follow_up',
        entityId: id,
        details: { scheduled_at: nextDate.toISOString(), channel: channel || row.channel },
      });
      return res.json(updated.rows[0]);
    }
    if (channel) {
      if (row.status === 'sent') return res.status(400).json({ error: 'This follow-up was already sent.' });
      const updated = await pool.query(
        `UPDATE follow_ups SET channel = $3, updated_at = NOW()
         WHERE id = $1 AND tenant_id = $2 RETURNING *`,
        [id, tenantId, channel]
      );
      return res.json(updated.rows[0]);
    }
    return res.status(400).json({ error: 'Nothing to update.' });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

export default router;
