import { Router } from 'express';
import { z } from 'zod';
import { AuthRequest, authenticate, tenantScope, requireTenant, requireRole, requireActiveSubscription } from '../middleware/auth';
import pool from '../db/connection';
import auditLog from '../utils/audit';
import { normalizePhone } from '../utils/phone';
import { isUuid, parseBody } from '../utils/validation';
import { escapeCsvCell } from '../utils/csv';
import { emitEvent } from '../services/automation';

const router = Router();
router.use(authenticate);
router.use(tenantScope);
router.use(requireTenant);

const LEAD_STATUSES = [
  'new', 'contacted', 'info_collected', 'qualified', 'requirements_sent',
  'follow_up', 'interested', 'application', 'acquired', 'not_interested',
  'unqualified', 'lost', 'opted_out',
] as const;

function boundedInt(value: any, fallback: number, min: number, max: number): number {
  const n = Number.parseInt(String(value ?? ''), 10);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(Math.max(n, min), max);
}

function validPhone(raw: any): string | null {
  const phone = normalizePhone(String(raw ?? ''));
  if (phone.length < 6 || phone.length > 15) return null;
  return phone;
}

async function tenantUserExists(tenantId: string, userId: string | null | undefined): Promise<boolean> {
  if (!userId) return true;
  const result = await pool.query(
    'SELECT 1 FROM users WHERE id = $1 AND tenant_id = $2',
    [userId, tenantId]
  );
  return result.rows.length > 0;
}

// List leads with filters
router.get('/', async (req: AuthRequest, res) => {
  try {
    const tenantId = (req as any).tenantId;
    const status = req.query.status as string | undefined;
    const search = req.query.search as string | undefined;
    const assigned_to = req.query.assigned_to as string | undefined;
    const page = boundedInt(req.query.page, 1, 1, 1000000);
    const limit = boundedInt(req.query.limit, 20, 1, 100);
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

    const offset = (page - 1) * limit;
    const sortCol = ['created_at', 'updated_at', 'full_name', 'status', 'last_activity_at'].includes(sort) ? sort : 'created_at';
    const sortOrder = order === 'asc' ? 'ASC' : 'DESC';

    const countRes = await pool.query(`SELECT COUNT(*) FROM leads l ${where}`, params);
    const total = parseInt(countRes.rows[0].count, 10);

    const result = await pool.query(
      `SELECT l.*, u.first_name as assigned_first, u.last_name as assigned_last
       FROM leads l LEFT JOIN users u ON l.assigned_to = u.id
       ${where} ORDER BY l.${sortCol} ${sortOrder} NULLS LAST, l.id DESC LIMIT $${idx++} OFFSET $${idx++}`,
      [...params, limit, offset]
    );

    res.json({
      data: result.rows,
      pagination: { page, limit, total, pages: Math.ceil(total / limit) },
    });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// Export leads as CSV (must stay above /:id). Values are escaped and formula-safe.
router.get('/export/csv', async (req: AuthRequest, res) => {
  try {
    const tenantId = (req as any).tenantId;
    const result = await pool.query(
      `SELECT l.id, l.phone, l.full_name, l.email, l.location, l.product_interest, l.status, l.source,
              l.lead_score, l.opted_out, l.created_at, l.last_activity_at,
              u.email as assigned_email
       FROM leads l LEFT JOIN users u ON l.assigned_to = u.id
       WHERE l.tenant_id = $1 ORDER BY l.created_at DESC`,
      [tenantId]
    );

    const headers = [
      'ID', 'Phone', 'Name', 'Email', 'Location', 'Product Interest', 'Status', 'Source',
      'Score', 'Opted Out', 'Created', 'Last Activity', 'Assigned To',
    ];
    const rows = result.rows.map((r) => [
      r.id, r.phone, r.full_name, r.email, r.location, r.product_interest, r.status, r.source,
      r.lead_score, r.opted_out, r.created_at instanceof Date ? r.created_at.toISOString() : r.created_at,
      r.last_activity_at instanceof Date ? r.last_activity_at.toISOString() : r.last_activity_at,
      r.assigned_email,
    ].map(escapeCsvCell).join(','));

    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename=leads.csv');
    res.setHeader('Cache-Control', 'no-store');
    res.send('\uFEFF' + [headers.map(escapeCsvCell).join(','), ...rows].join('\r\n'));
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// Bulk assign (must stay above /:id)
const assignSchema = z.object({
  leadIds: z.array(z.string().uuid()).min(1).max(500),
  userId: z.string().uuid().nullable(),
});

router.post('/assign', requireRole('admin', 'sales_manager', 'sales_rep'), async (req: AuthRequest, res) => {
  const parsed = parseBody(assignSchema, req.body);
  if (!parsed.ok) return res.status(400).json({ error: parsed.error });
  try {
    const tenantId = (req as any).tenantId;
    const { leadIds, userId } = parsed.data;
    if (!(await tenantUserExists(tenantId, userId))) {
      return res.status(400).json({ error: 'Assigned user not found in this workspace.' });
    }

    const result = await pool.query(
      `UPDATE leads SET assigned_to = $1, last_activity_at = NOW()
       WHERE id = ANY($2::uuid[]) AND tenant_id = $3 RETURNING id`,
      [userId, leadIds, tenantId]
    );

    await auditLog({
      tenantId,
      userId: req.user!.id,
      action: 'lead.assigned',
      entityType: 'lead',
      details: { leadIds: leadIds, assignedTo: userId, updated: result.rowCount },
    });

    res.json({ message: 'Leads assigned', updated: result.rowCount });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// Get single lead with details
router.get('/:id', async (req: AuthRequest, res) => {
  try {
    const tenantId = (req as any).tenantId;
    const id = String(req.params.id);
    if (!isUuid(id)) return res.status(404).json({ error: 'Lead not found' });

    const leadRes = await pool.query(
      `SELECT l.*, u.first_name as assigned_first, u.last_name as assigned_last, u.email as assigned_email
       FROM leads l LEFT JOIN users u ON l.assigned_to = u.id
       WHERE l.id = $1 AND l.tenant_id = $2`,
      [id, tenantId]
    );
    if (leadRes.rows.length === 0) {
      return res.status(404).json({ error: 'Lead not found' });
    }

    const lead = leadRes.rows[0];

    const convRes = await pool.query(
      `SELECT * FROM conversations WHERE lead_id = $1 AND tenant_id = $2 ORDER BY created_at DESC`,
      [id, tenantId]
    );

    const reqRes = await pool.query(
      `SELECT lr.*, r.title, r.category FROM lead_requirements lr JOIN requirements r ON lr.requirement_id = r.id
       WHERE lr.lead_id = $1 AND lr.tenant_id = $2 ORDER BY lr.sent_at DESC`,
      [id, tenantId]
    );

    const fuRes = await pool.query(
      `SELECT * FROM follow_ups WHERE lead_id = $1 AND tenant_id = $2 ORDER BY scheduled_at`,
      [id, tenantId]
    );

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

const createLeadSchema = z.object({
  phone: z.string().trim().min(6).max(30),
  full_name: z.string().trim().max(255).optional().nullable(),
  email: z.union([z.string().trim().email('must be a valid email').max(255), z.literal('')]).optional().nullable(),
  location: z.string().trim().max(255).optional().nullable(),
  product_interest: z.string().trim().max(255).optional().nullable(),
  source: z.string().trim().max(50).optional(),
  consent_given: z.boolean().optional(),
  assigned_to: z.string().uuid().nullable().optional(),
});

// Create lead (manual or imported)
router.post('/', requireRole('admin', 'sales_manager', 'sales_rep'), requireActiveSubscription, async (req: AuthRequest, res) => {
  const parsed = parseBody(createLeadSchema, req.body);
  if (!parsed.ok) return res.status(400).json({ error: parsed.error });
  try {
    const tenantId = (req as any).tenantId;
    const data = parsed.data;
    const phone = validPhone(data.phone);
    if (!phone) return res.status(400).json({ error: 'Enter a phone number with the country code, e.g. +256700000000.' });
    if (data.assigned_to && !(await tenantUserExists(tenantId, data.assigned_to))) {
      return res.status(400).json({ error: 'Assigned user not found in this workspace.' });
    }

    const existing = await pool.query(
      `SELECT id FROM leads WHERE tenant_id = $1 AND (phone = $2 OR regexp_replace(phone, '[^0-9]', '', 'g') = $2) LIMIT 1`,
      [tenantId, phone]
    );
    if (existing.rows.length > 0) {
      return res.status(409).json({ error: 'Lead already exists', leadId: existing.rows[0].id });
    }

    const consent = data.consent_given === true;
    const result = await pool.query(
      `INSERT INTO leads (tenant_id, phone, full_name, email, location, product_interest, source,
                          consent_given, consent_at, assigned_to)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) RETURNING *`,
      [
        tenantId,
        phone,
        data.full_name || null,
        data.email ? data.email.toLowerCase() : null,
        data.location || null,
        data.product_interest || null,
        data.source || 'manual',
        consent,
        consent ? new Date() : null,
        data.assigned_to || null,
      ]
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
      details: { phone, source: data.source || 'manual' },
    });

    void emitEvent(tenantId, 'lead.created', lead.id, {
      leadId: lead.id,
      status: lead.status || 'new',
      source: lead.source || 'manual',
      name: lead.full_name || null,
    });

    res.status(201).json(lead);
  } catch (err: any) {
    if (err?.code === '23505') return res.status(409).json({ error: 'Lead already exists' });
    res.status(500).json({ error: err.message });
  }
});

const updateLeadSchema = z.object({
  phone: z.string().trim().min(6).max(30).optional(),
  full_name: z.string().trim().max(255).nullable().optional(),
  email: z.union([z.string().trim().email('must be a valid email').max(255), z.literal('')]).nullable().optional(),
  location: z.string().trim().max(255).nullable().optional(),
  product_interest: z.string().trim().max(255).nullable().optional(),
  qualifying_answers: z.record(z.any()).optional(),
  lead_score: z.number().int().min(0).max(1000).optional(),
  status: z.enum(LEAD_STATUSES).optional(),
  assigned_to: z.string().uuid().nullable().optional(),
  tags: z.array(z.string().trim().min(1).max(50)).max(30).optional(),
  notes: z.string().max(10000).nullable().optional(),
  consent_given: z.boolean().optional(),
  opted_out: z.boolean().optional(),
});

// Update lead
router.put('/:id', requireRole('admin', 'sales_manager', 'sales_rep'), async (req: AuthRequest, res) => {
  const id = String(req.params.id);
  if (!isUuid(id)) return res.status(404).json({ error: 'Lead not found' });
  const parsed = parseBody(updateLeadSchema, req.body);
  if (!parsed.ok) return res.status(400).json({ error: parsed.error });
  try {
    const tenantId = (req as any).tenantId;
    const fields: any = parsed.data;

    const existing = await pool.query(
      'SELECT id, phone, status, opted_out FROM leads WHERE id = $1 AND tenant_id = $2',
      [id, tenantId]
    );
    if (existing.rows.length === 0) return res.status(404).json({ error: 'Lead not found' });
    const current = existing.rows[0];

    const sets: string[] = [];
    const params: any[] = [];
    let idx = 1;
    const add = (sql: string, value: any) => {
      sets.push(sql.replace('?', `$${idx++}`));
      params.push(value);
    };

    if (fields.phone !== undefined) {
      const phone = validPhone(fields.phone);
      if (!phone) return res.status(400).json({ error: 'Enter a phone number with the country code, e.g. +256700000000.' });
      const clash = await pool.query(
        `SELECT id FROM leads WHERE tenant_id = $1 AND id <> $2
           AND (phone = $3 OR regexp_replace(phone, '[^0-9]', '', 'g') = $3) LIMIT 1`,
        [tenantId, id, phone]
      );
      if (clash.rows.length > 0) return res.status(409).json({ error: 'Another lead already uses that phone number.' });
      add('phone = ?', phone);
    }
    if (fields.full_name !== undefined) add('full_name = ?', fields.full_name || null);
    if (fields.email !== undefined) add('email = ?', fields.email ? String(fields.email).toLowerCase() : null);
    if (fields.location !== undefined) add('location = ?', fields.location || null);
    if (fields.product_interest !== undefined) add('product_interest = ?', fields.product_interest || null);
    if (fields.qualifying_answers !== undefined) add('qualifying_answers = ?', JSON.stringify(fields.qualifying_answers));
    if (fields.lead_score !== undefined) add('lead_score = ?', fields.lead_score);
    if (fields.tags !== undefined) add('tags = ?', fields.tags);
    if (fields.notes !== undefined) add('notes = ?', fields.notes);
    if (fields.assigned_to !== undefined) {
      if (!(await tenantUserExists(tenantId, fields.assigned_to))) {
        return res.status(400).json({ error: 'Assigned user not found in this workspace.' });
      }
      add('assigned_to = ?', fields.assigned_to);
    }
    if (fields.consent_given !== undefined) {
      add('consent_given = ?', fields.consent_given);
      if (fields.consent_given === true) sets.push(`consent_at = COALESCE(consent_at, NOW())`);
    }

    // Opt-out / status transitions stay consistent with each other.
    const wasOptedOut = current.opted_out === true;
    const explicitOptOut = fields.opted_out !== undefined;
    const explicitStatus = fields.status !== undefined;
    let nextOptedOut = explicitOptOut ? Boolean(fields.opted_out) : wasOptedOut;
    let nextStatus = explicitStatus ? fields.status : current.status;

    if (nextStatus === 'opted_out') {
      nextOptedOut = true;
    } else if (explicitStatus && !explicitOptOut && wasOptedOut) {
      // Staff explicitly moved the lead out of 'opted_out'.
      nextOptedOut = false;
    }
    if (nextOptedOut) {
      nextStatus = 'opted_out';
    } else if (current.status === 'opted_out' && (explicitOptOut || explicitStatus)) {
      nextStatus = explicitStatus && nextStatus !== 'opted_out' ? nextStatus : 'contacted';
    }

    if (explicitOptOut || explicitStatus || nextOptedOut !== wasOptedOut) {
      add('opted_out = ?', nextOptedOut);
      sets.push(nextOptedOut ? 'opted_out_at = COALESCE(opted_out_at, NOW())' : 'opted_out_at = NULL');
    }
    if (explicitStatus || nextStatus !== current.status) {
      add('status = ?', nextStatus);
    }
    if (sets.length === 0) return res.status(400).json({ error: 'No fields to update' });

    if (fields.status === 'acquired') {
      sets.push('acquired_at = NOW()');
      add('acquired_by = ?', req.user!.id);
    }
    sets.push('last_activity_at = NOW()');
    sets.push('updated_at = NOW()');

    params.push(id);
    params.push(tenantId);
    const result = await pool.query(
      `UPDATE leads SET ${sets.join(', ')} WHERE id = $${idx++} AND tenant_id = $${idx} RETURNING *`,
      params
    );

    if (nextOptedOut) {
      await pool.query(
        `UPDATE follow_ups SET status = 'cancelled', locked_until = NULL, updated_at = NOW()
         WHERE lead_id = $1 AND tenant_id = $2 AND status IN ('pending', 'processing')`,
        [id, tenantId]
      );
    }

    await auditLog({
      tenantId,
      userId: req.user!.id,
      action: 'lead.updated',
      entityType: 'lead',
      entityId: id,
      details: { ...fields, ...(fields.notes ? { notes: 'updated' } : {}) },
    });

    if (nextStatus !== current.status) {
      void emitEvent(tenantId, 'lead.status_changed', `${id}:${Date.now()}`, {
        leadId: id,
        status: nextStatus,
        previous_status: current.status,
      });
    }

    res.json(result.rows[0]);
  } catch (err: any) {
    if (err?.code === '23505') return res.status(409).json({ error: 'Another lead already uses that phone number.' });
    res.status(500).json({ error: err.message });
  }
});

// Delete lead
router.delete('/:id', requireRole('admin', 'sales_manager'), async (req: AuthRequest, res) => {
  try {
    const tenantId = (req as any).tenantId;
    const id = String(req.params.id);
    if (!isUuid(id)) return res.status(404).json({ error: 'Lead not found' });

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

export default router;
