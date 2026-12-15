import { Router } from 'express';
import { AuthRequest, authenticate, tenantScope, requireTenant } from '../middleware/auth';
import pool from '../db/connection';
import auditLog from '../utils/audit';
import multer from 'multer';
import config from '../config';

const router = Router();
router.use(authenticate);
router.use(tenantScope);
router.use(requireTenant);

// Files are held in memory and saved in the database, so no disk is needed.
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: config.maxFileSize } });

// List requirements
router.get('/', async (req: AuthRequest, res) => {
  try {
    const tenantId = (req as any).tenantId;
    const result = await pool.query(
      'SELECT * FROM requirements WHERE tenant_id = $1 ORDER BY sort_order, created_at DESC',
      [tenantId]
    );
    res.json(result.rows);
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// Create requirement
router.post('/', async (req: AuthRequest, res) => {
  try {
    const tenantId = (req as any).tenantId;
    const { title, description, category, external_link, applies_to_products, applies_to_statuses, is_active, sort_order } = req.body;

    const result = await pool.query(
      `INSERT INTO requirements (tenant_id, title, description, category, external_link, applies_to_products, applies_to_statuses, is_active, sort_order, created_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING *`,
      [tenantId, title, description, category || 'general', external_link, applies_to_products || [], applies_to_statuses || [], is_active !== false, sort_order || 0, req.user!.id]
    );
    res.status(201).json(result.rows[0]);
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// Upload file for requirement
router.post('/:id/upload', upload.single('file'), async (req: AuthRequest, res) => {
  try {
    const tenantId = (req as any).tenantId;
    const id = req.params.id as string;
    if (!req.file) return res.status(400).json({ error: 'No file uploaded' });

    const blob = await pool.query(
      `INSERT INTO file_blobs (tenant_id, name, mime_type, file_size, data)
       VALUES ($1, $2, $3, $4, $5) RETURNING id`,
      [tenantId, req.file.originalname, req.file.mimetype, req.file.size, req.file.buffer]
    );

    const result = await pool.query(
      `UPDATE requirements SET file_url = $1, file_name = $2, file_size = $3, file_mime_type = $4, updated_at = NOW()
       WHERE id = $5 AND tenant_id = $6 RETURNING *`,
      [`/api/files/${blob.rows[0].id}`, req.file.originalname, req.file.size, req.file.mimetype, id, tenantId]
    );

    if (result.rows.length === 0) return res.status(404).json({ error: 'Requirement not found' });
    res.json(result.rows[0]);
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// Update requirement
router.put('/:id', async (req: AuthRequest, res) => {
  try {
    const tenantId = (req as any).tenantId;
    const id = req.params.id as string;
    const fields = req.body;
    const allowed = ['title', 'description', 'category', 'external_link', 'applies_to_products', 'applies_to_statuses', 'is_active', 'sort_order'];
    const sets: string[] = [];
    const params: any[] = [];
    let idx = 1;
    for (const key of allowed) {
      if (fields[key] !== undefined) {
        sets.push(`${key} = $${idx++}`);
        params.push(fields[key]);
      }
    }
    if (sets.length === 0) return res.status(400).json({ error: 'No fields' });
    params.push(id); params.push(tenantId);
    const result = await pool.query(
      `UPDATE requirements SET ${sets.join(', ')}, updated_at = NOW() WHERE id = $${idx++} AND tenant_id = $${idx} RETURNING *`,
      params
    );
    if (result.rows.length === 0) return res.status(404).json({ error: 'Not found' });
    res.json(result.rows[0]);
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// Delete requirement
router.delete('/:id', async (req: AuthRequest, res) => {
  try {
    const tenantId = (req as any).tenantId;
    const id = req.params.id as string;
    const result = await pool.query('DELETE FROM requirements WHERE id = $1 AND tenant_id = $2 RETURNING id', [id, tenantId]);
    if (result.rows.length === 0) return res.status(404).json({ error: 'Not found' });
    res.json({ message: 'Deleted' });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// Send requirements to a lead
router.post('/send-to-lead', async (req: AuthRequest, res) => {
  try {
    const tenantId = (req as any).tenantId;
    const { leadId, requirementIds, channel = 'whatsapp' } = req.body;

    if (!leadId || !requirementIds || !Array.isArray(requirementIds)) {
      return res.status(400).json({ error: 'leadId and requirementIds required' });
    }

    // Get lead
    const leadRes = await pool.query('SELECT * FROM leads WHERE id = $1 AND tenant_id = $2', [leadId, tenantId]);
    if (leadRes.rows.length === 0) return res.status(404).json({ error: 'Lead not found' });
    const lead = leadRes.rows[0];

    // Get requirements
    const reqRes = await pool.query(
      'SELECT * FROM requirements WHERE id = ANY($1) AND tenant_id = $2',
      [requirementIds, tenantId]
    );

    // Get tenant settings for WhatsApp/email config
    const settingsRes = await pool.query('SELECT * FROM tenant_settings WHERE tenant_id = $1', [tenantId]);
    const settings = settingsRes.rows[0];

    const sent: string[] = [];

    for (const reqItem of reqRes.rows) {
      // Record in lead_requirements
      await pool.query(
        `INSERT INTO lead_requirements (tenant_id, lead_id, requirement_id, sent_via)
         VALUES ($1, $2, $3, $4) ON CONFLICT (lead_id, requirement_id) DO UPDATE SET sent_via = $4, sent_at = NOW()`,
        [tenantId, leadId, reqItem.id, channel]
      );
      sent.push(reqItem.id);
    }

    // Update lead status
    await pool.query(
      `UPDATE leads SET status = 'requirements_sent', requirements_sent_at = NOW(), last_activity_at = NOW() WHERE id = $1`,
      [leadId]
    );

    // Create follow-ups based on rules
    const rules = settings?.followup_rules || { first_hours: 24, second_days: 3, third_days: 7, max_followups: 5 };
    const now = new Date();
    const followups = [
      { num: 1, date: new Date(now.getTime() + (rules.first_hours || 24) * 3600000) },
      { num: 2, date: new Date(now.getTime() + (rules.second_days || 3) * 86400000) },
      { num: 3, date: new Date(now.getTime() + (rules.third_days || 7) * 86400000) },
    ];

    for (const fu of followups) {
      await pool.query(
        `INSERT INTO follow_ups (tenant_id, lead_id, followup_number, scheduled_at, channel, message_template)
         VALUES ($1, $2, $3, $4, $5, $6)`,
        [tenantId, leadId, fu.num, fu.date, channel, `Follow-up #${fu.num} for ${lead.full_name || lead.phone}`]
      );
    }

    await pool.query(
      `INSERT INTO lead_activities (tenant_id, lead_id, activity_type, description, performed_by)
       VALUES ($1, $2, 'requirements_sent', $3, $4)`,
      [tenantId, leadId, `Sent ${sent.length} requirement(s) via ${channel}`, req.user!.id]
    );

    await auditLog({
      tenantId,
      userId: req.user!.id,
      action: 'requirements.sent',
      entityType: 'lead',
      entityId: leadId,
      details: { requirementIds: sent, channel },
    });

    // TODO: Actually send via WhatsApp and Email
    res.json({ message: `Requirements sent to lead`, sent: sent.length, followUpsCreated: followups.length });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

export default router;
