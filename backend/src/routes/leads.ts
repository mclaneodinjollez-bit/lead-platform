import { Router } from 'express';
import { AuthRequest, authenticate, tenantScope, requireTenant } from '../middleware/auth';
import pool from '../db/connection';
import auditLog from '../utils/audit';

const router = Router();
router.use(authenticate);
router.use(tenantScope);
router.use(requireTenant);

// List leads with filters
router.get('/', async (req: AuthRequest, res) => {
  try {
    const tenantId = (req as any).tenantId;
    const status = req.query.status as string | undefined;
    const search = req.query.search as string | undefined;
    const assigned_to = req.query.assigned_to as string | undefined;
    const page = (req.query.page as string) || '1';
    const limit = (req.query.limit as string) || '20';
    const sort = (req.query.sort as string) || 'created_at';
    const order = (req.query.order as string) || 'desc';

    let where = 'WHERE l.tenant_id = $1';
    const params: any[] = [tenantId];
    let idx = 2;

    if (status) {
      where += ` AND l.status = $${idx++}`;
      params.push(status);
    }
    if (assigned_to) {
      where += ` AND l.assigned_to = $${idx++}`;
      params.push(assigned_to);
    }
    if (search) {
      where += ` AND (l.full_name ILIKE $${idx} OR l.phone ILIKE $${idx} OR l.email ILIKE $${idx})`;
      params.push(`%${search}%`);
      idx++;
    }

    const offset = (parseInt(page as string) - 1) * parseInt(limit as string);
    const sortCol = ['created_at', 'updated_at', 'full_name', 'status', 'last_activity_at'].includes(sort as string) ? sort : 'created_at';
    const sortOrder = order === 'asc' ? 'ASC' : 'DESC';

    const countRes = await pool.query(`SELECT COUNT(*) FROM leads l ${where}`, params);
    const total = parseInt(countRes.rows[0].count);

    const result = await pool.query(
      `SELECT l.*, u.first_name as assigned_first, u.last_name as assigned_last
       FROM leads l LEFT JOIN users u ON l.assigned_to = u.id
       ${where} ORDER BY l.${sortCol} ${sortOrder} LIMIT $${idx++} OFFSET $${idx++}`,
      [...params, parseInt(limit as string), offset]
    );

    res.json({
      data: result.rows,
      pagination: {
        page: parseInt(page as string),
        limit: parseInt(limit as string),
        total,
        pages: Math.ceil(total / parseInt(limit as string)),
      },
    });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// Get single lead with details
router.get('/:id', async (req: AuthRequest, res) => {
  try {
    const tenantId = (req as any).tenantId;
    const id = req.params.id as string;

    const leadRes = await pool.query(
      `SELECT l.*, u.first_name as assigned_first, u.last_name as assigned_last
       FROM leads l LEFT JOIN users u ON l.assigned_to = u.id
       WHERE l.id = $1 AND l.tenant_id = $2`,
      [id, tenantId]
    );
    if (leadRes.rows.length === 0) {
      return res.status(404).json({ error: 'Lead not found' });
    }

    const lead = leadRes.rows[0];

    // Get conversations
    const convRes = await pool.query(
      `SELECT * FROM conversations WHERE lead_id = $1 AND tenant_id = $2 ORDER BY created_at DESC`,
      [id, tenantId]
    );

    // Get requirements sent
    const reqRes = await pool.query(
      `SELECT lr.*, r.title, r.category FROM lead_requirements lr JOIN requirements r ON lr.requirement_id = r.id
       WHERE lr.lead_id = $1 AND lr.tenant_id = $2`,
      [id, tenantId]
    );

    // Get follow-ups
    const fuRes = await pool.query(
      `SELECT * FROM follow_ups WHERE lead_id = $1 AND tenant_id = $2 ORDER BY scheduled_at`,
      [id, tenantId]
    );

    // Get activities
    const actRes = await pool.query(
      `SELECT * FROM lead_activities WHERE lead_id = $1 AND tenant_id = $2 ORDER BY created_at DESC LIMIT 50`,
      [id, tenantId]
    );

    res.json({
      ...lead,
      conversations: convRes.rows,
      requirements: reqRes.rows,
      followUps: fuRes.rows,
      activities: actRes.rows,
    });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// Create lead (manual or from WhatsApp)
router.post('/', async (req: AuthRequest, res) => {
  try {
    const tenantId = (req as any).tenantId;
    const { phone, full_name, email, location, product_interest, source, consent_given } = req.body;

    if (!phone) {
      return res.status(400).json({ error: 'Phone number required' });
    }

    // Check duplicate
    const existing = await pool.query(
      'SELECT id FROM leads WHERE tenant_id = $1 AND phone = $2',
      [tenantId, phone]
    );
    if (existing.rows.length > 0) {
      return res.status(409).json({ error: 'Lead already exists', leadId: existing.rows[0].id });
    }

    const result = await pool.query(
      `INSERT INTO leads (tenant_id, phone, full_name, email, location, product_interest, source, consent_given, consent_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING *`,
      [tenantId, phone, full_name, email, location, product_interest, source || 'manual', consent_given || false, consent_given ? new Date() : null]
    );

    const lead = result.rows[0];

    await pool.query(
      `INSERT INTO lead_activities (tenant_id, lead_id, activity_type, description, performed_by)
       VALUES ($1, $2, 'lead_created', 'Lead created', $3)`,
      [tenantId, lead.id, req.user!.id]
    );

    await auditLog({
      tenantId,
      userId: req.user!.id,
      action: 'lead.created',
      entityType: 'lead',
      entityId: lead.id,
      details: { phone, source },
    });

    res.status(201).json(lead);
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// Update lead
router.put('/:id', async (req: AuthRequest, res) => {
  try {
    const tenantId = (req as any).tenantId;
    const id = req.params.id as string;
    const fields = req.body;

    const allowed = ['full_name', 'email', 'location', 'product_interest', 'qualifying_answers', 'lead_score',
      'status', 'assigned_to', 'tags', 'notes', 'consent_given', 'opted_out'];

    const sets: string[] = [];
    const params: any[] = [];
    let idx = 1;

    for (const key of allowed) {
      if (fields[key] !== undefined) {
        sets.push(`${key} = $${idx++}`);
        params.push(fields[key]);
      }
    }

    if (sets.length === 0) {
      return res.status(400).json({ error: 'No fields to update' });
    }

    // Handle status transitions
    if (fields.status === 'acquired' && fields.status !== undefined) {
      sets.push(`acquired_at = NOW()`);
      sets.push(`acquired_by = $${idx++}`);
      params.push(req.user!.id);
    }
    if (fields.opted_out === true) {
      sets.push(`opted_out_at = NOW()`);
    }
    if (fields.consent_given === true) {
      sets.push(`consent_at = NOW()`);
    }

    sets.push(`last_activity_at = NOW()`);
    params.push(id);
    params.push(tenantId);

    const result = await pool.query(
      `UPDATE leads SET ${sets.join(', ')} WHERE id = $${idx++} AND tenant_id = $${idx} RETURNING *`,
      params
    );

    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'Lead not found' });
    }

    await auditLog({
      tenantId,
      userId: req.user!.id,
      action: 'lead.updated',
      entityType: 'lead',
      entityId: id,
      details: fields,
    });

    res.json(result.rows[0]);
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// Delete lead
router.delete('/:id', async (req: AuthRequest, res) => {
  try {
    const tenantId = (req as any).tenantId;
    const id = req.params.id as string;

    const result = await pool.query(
      'DELETE FROM leads WHERE id = $1 AND tenant_id = $2 RETURNING id',
      [id, tenantId]
    );

    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'Lead not found' });
    }

    await auditLog({
      tenantId,
      userId: req.user!.id,
      action: 'lead.deleted',
      entityType: 'lead',
      entityId: id,
    });

    res.json({ message: 'Lead deleted' });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// Bulk assign
router.post('/assign', async (req: AuthRequest, res) => {
  try {
    const tenantId = (req as any).tenantId;
    const { leadIds, userId } = req.body;

    await pool.query(
      'UPDATE leads SET assigned_to = $1, last_activity_at = NOW() WHERE id = ANY($2) AND tenant_id = $3',
      [userId, leadIds, tenantId]
    );

    res.json({ message: 'Leads assigned' });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// Export leads as CSV
router.get('/export/csv', async (req: AuthRequest, res) => {
  try {
    const tenantId = (req as any).tenantId;
    const result = await pool.query(
      `SELECT id, phone, full_name, email, location, product_interest, status, source, lead_score, created_at, last_activity_at
       FROM leads WHERE tenant_id = $1 ORDER BY created_at DESC`,
      [tenantId]
    );

    const headers = ['ID', 'Phone', 'Name', 'Email', 'Location', 'Product Interest', 'Status', 'Source', 'Score', 'Created', 'Last Activity'];
    const rows = result.rows.map(r =>
      [r.id, r.phone, r.full_name, r.email, r.location, r.product_interest, r.status, r.source, r.lead_score, r.created_at, r.last_activity_at]
        .map(v => `"${(v || '').toString().replace(/"/g, '""')}"`).join(',')
    );

    res.setHeader('Content-Type', 'text/csv');
    res.setHeader('Content-Disposition', 'attachment; filename=leads.csv');
    res.send([headers.join(','), ...rows].join('\n'));
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

export default router;
