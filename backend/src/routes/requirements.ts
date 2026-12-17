import { Router } from 'express';
import { z } from 'zod';
import { AuthRequest, authenticate, tenantScope, requireTenant, requireRole } from '../middleware/auth';
import pool from '../db/connection';
import auditLog from '../utils/audit';
import multer from 'multer';
import config from '../config';
import { uploadError } from '../utils/files';
import { httpUrlSchema, isUuid, parseBody } from '../utils/validation';
import { sendRequirementsToLead } from '../services/delivery';
import { getTenantSettings } from '../services/tenant-settings';
import { scheduleLeadFollowUps } from '../services/followup';
import { signFilePath } from '../utils/file-links';

const router = Router();
router.use(authenticate);
router.use(tenantScope);
router.use(requireTenant);

// Files are held in memory and saved in the database, so no disk is needed.
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: config.maxFileSize } });

const CATEGORIES = ['general', 'application', 'document', 'link', 'form', 'brochure'] as const;

const requirementSchema = z.object({
  title: z.string().trim().min(1).max(255),
  description: z.string().trim().max(5000).optional().nullable(),
  category: z.enum(CATEGORIES).optional(),
  external_link: httpUrlSchema.optional().nullable().or(z.literal('')),
  applies_to_products: z.array(z.string().trim().max(100)).max(50).optional(),
  applies_to_statuses: z.array(z.string().trim().max(50)).max(50).optional(),
  is_active: z.boolean().optional(),
  sort_order: z.number().int().min(-100000).max(100000).optional(),
});

const updateRequirementSchema = requirementSchema.partial();

// List requirements
router.get('/', async (req: AuthRequest, res) => {
  try {
    const tenantId = (req as any).tenantId;
    const result = await pool.query(
      'SELECT * FROM requirements WHERE tenant_id = $1 ORDER BY sort_order, created_at DESC',
      [tenantId]
    );
    res.json(
      result.rows.map((row) => ({
        ...row,
        download_url: row.file_url ? signFilePath(row.file_url, 7 * 24 * 3600) : null,
      }))
    );
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// Create requirement
router.post('/', requireRole('admin', 'sales_manager'), async (req: AuthRequest, res) => {
  const parsed = parseBody(requirementSchema, req.body);
  if (!parsed.ok) return res.status(400).json({ error: parsed.error });
  try {
    const tenantId = (req as any).tenantId;
    const data = parsed.data;
    const result = await pool.query(
      `INSERT INTO requirements
         (tenant_id, title, description, category, external_link, applies_to_products, applies_to_statuses, is_active, sort_order, created_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING *`,
      [
        tenantId,
        data.title,
        data.description || null,
        data.category || 'general',
        data.external_link || null,
        data.applies_to_products || [],
        data.applies_to_statuses || [],
        data.is_active !== false,
        data.sort_order || 0,
        req.user!.id,
      ]
    );
    await auditLog({
      tenantId,
      userId: req.user!.id,
      action: 'requirement.created',
      entityType: 'requirement',
      entityId: result.rows[0].id,
    });
    res.status(201).json(result.rows[0]);
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// Upload file for requirement
router.post('/:id/upload', requireRole('admin', 'sales_manager'), upload.single('file'), async (req: AuthRequest, res) => {
  try {
    const tenantId = (req as any).tenantId;
    const id = req.params.id as string;
    if (!isUuid(id)) return res.status(404).json({ error: 'Requirement not found' });
    if (!req.file) return res.status(400).json({ error: 'No file uploaded' });

    const invalid = uploadError(req.file);
    if (invalid) return res.status(400).json({ error: invalid });

    const owned = await pool.query(
      'SELECT id, file_url FROM requirements WHERE id = $1 AND tenant_id = $2',
      [id, tenantId]
    );
    if (owned.rows.length === 0) return res.status(404).json({ error: 'Requirement not found' });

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

    // Remove the old stored file if this upload replaced one.
    const oldMatch = String(owned.rows[0].file_url || '').match(/^\/api\/files\/([0-9a-fA-F-]{36})$/);
    if (oldMatch) {
      await pool.query('DELETE FROM file_blobs WHERE id = $1 AND tenant_id = $2', [oldMatch[1], tenantId]);
    }

    res.json(result.rows[0]);
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// Update requirement
router.put('/:id', requireRole('admin', 'sales_manager'), async (req: AuthRequest, res) => {
  const id = String(req.params.id);
  if (!isUuid(id)) return res.status(404).json({ error: 'Requirement not found' });
  const parsed = parseBody(updateRequirementSchema, req.body);
  if (!parsed.ok) return res.status(400).json({ error: parsed.error });
  try {
    const tenantId = (req as any).tenantId;
    const fields: any = parsed.data;
    const allowed = ['title', 'description', 'category', 'external_link', 'applies_to_products', 'applies_to_statuses', 'is_active', 'sort_order'];
    const sets: string[] = [];
    const params: any[] = [];
    let idx = 1;
    for (const key of allowed) {
      if (fields[key] !== undefined) {
        sets.push(`${key} = $${idx++}`);
        params.push(fields[key] === '' && key === 'external_link' ? null : fields[key]);
      }
    }
    if (sets.length === 0) return res.status(400).json({ error: 'No fields to update' });
    params.push(id);
    params.push(tenantId);
    const result = await pool.query(
      `UPDATE requirements SET ${sets.join(', ')}, updated_at = NOW() WHERE id = $${idx++} AND tenant_id = $${idx} RETURNING *`,
      params
    );
    if (result.rows.length === 0) return res.status(404).json({ error: 'Requirement not found' });
    res.json(result.rows[0]);
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// Delete requirement
router.delete('/:id', requireRole('admin', 'sales_manager'), async (req: AuthRequest, res) => {
  try {
    const tenantId = (req as any).tenantId;
    const id = req.params.id as string;
    if (!isUuid(id)) return res.status(404).json({ error: 'Requirement not found' });
    const result = await pool.query(
      'DELETE FROM requirements WHERE id = $1 AND tenant_id = $2 RETURNING id, file_url',
      [id, tenantId]
    );
    if (result.rows.length === 0) return res.status(404).json({ error: 'Requirement not found' });

    const match = String(result.rows[0].file_url || '').match(/^\/api\/files\/([0-9a-fA-F-]{36})$/);
    if (match) {
      await pool.query('DELETE FROM file_blobs WHERE id = $1 AND tenant_id = $2', [match[1], tenantId]).catch(() => {});
    }
    res.json({ message: 'Deleted' });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

const sendSchema = z.object({
  leadId: z.string().uuid(),
  requirementIds: z.array(z.string().uuid()).min(1).max(50),
  channel: z.enum(['whatsapp', 'email', 'both']).optional().default('whatsapp'),
});

// Send requirements to a lead over WhatsApp, email or both, then schedule follow-ups.
router.post('/send-to-lead', requireRole('admin', 'sales_manager', 'sales_rep'), async (req: AuthRequest, res) => {
  const parsed = parseBody(sendSchema, req.body);
  if (!parsed.ok) return res.status(400).json({ error: parsed.error });
  const { leadId, channel } = parsed.data;
  const requirementIds = Array.from(new Set(parsed.data.requirementIds));

  try {
    const tenantId = (req as any).tenantId;

    const leadRes = await pool.query('SELECT * FROM leads WHERE id = $1 AND tenant_id = $2', [leadId, tenantId]);
    if (leadRes.rows.length === 0) return res.status(404).json({ error: 'Lead not found' });
    const lead = leadRes.rows[0];
    if (lead.opted_out) {
      return res.status(400).json({
        error: 'This lead has opted out of messages. They must reply START (or you can clear the opt-out on the lead) before anything can be sent.',
      });
    }

    const reqRes = await pool.query(
      'SELECT * FROM requirements WHERE id = ANY($1::uuid[]) AND tenant_id = $2 ORDER BY sort_order, created_at',
      [requirementIds, tenantId]
    );
    if (reqRes.rows.length !== requirementIds.length) {
      return res.status(404).json({ error: 'One or more requirements were not found.' });
    }

    const convRes = await pool.query(
      `SELECT id FROM conversations WHERE lead_id = $1 AND tenant_id = $2 AND status != 'closed'
       ORDER BY created_at DESC LIMIT 1`,
      [leadId, tenantId]
    );
    const conversationId = convRes.rows[0]?.id || null;

    const result = await sendRequirementsToLead({
      tenantId,
      lead,
      requirements: reqRes.rows,
      channel,
      sentBy: 'human',
      userId: req.user!.id,
      conversationId,
    });

    if (result.sent.length === 0) {
      const reason = result.channelErrors.join('; ') || 'No delivery channel was available.';
      await pool.query(
        `INSERT INTO lead_activities (tenant_id, lead_id, activity_type, description, performed_by)
         VALUES ($1, $2, 'requirements_send_failed', $3, $4)`,
        [tenantId, leadId, `Could not send requirements: ${reason}`.slice(0, 500), req.user!.id]
      );
      return res.status(502).json({
        error: `Requirements were not sent: ${reason}`,
        sent: 0,
        failed: result.failed,
        channelErrors: result.channelErrors,
      });
    }

    // Update lead status only after at least one channel accepted the message.
    const statusUpdate = await pool.query(
      `UPDATE leads SET status = CASE WHEN status = 'opted_out' THEN status ELSE 'requirements_sent' END,
              requirements_sent_at = NOW(), consent_given = true, consent_at = COALESCE(consent_at, NOW()),
              last_activity_at = NOW()
       WHERE id = $1 AND tenant_id = $2 RETURNING status`,
      [leadId, tenantId]
    );
    if (statusUpdate.rows[0]?.status === 'requirements_sent') {
      void import('../services/automation')
        .then(({ emitEvent }) =>
          emitEvent(tenantId, 'lead.status_changed', `${leadId}:${Date.now()}`, {
            leadId,
            status: 'requirements_sent',
          })
        )
        .catch(() => {});
    }

    const settings = await getTenantSettings(tenantId);
    const followUps = await scheduleLeadFollowUps(tenantId, leadId, settings || {});

    const failedText = result.failed.length > 0
      ? ` Failed: ${result.failed.map((f) => `${f.title} (${f.error})`).join('; ')}`.slice(0, 300)
      : '';
    await pool.query(
      `INSERT INTO lead_activities (tenant_id, lead_id, activity_type, description, performed_by)
       VALUES ($1, $2, 'requirements_sent', $3, $4)`,
      [tenantId, leadId, `Sent ${result.sent.length} requirement(s) via ${channel}.${failedText}`, req.user!.id]
    );

    await auditLog({
      tenantId,
      userId: req.user!.id,
      action: 'requirements.sent',
      entityType: 'lead',
      entityId: leadId,
      details: {
        requirementIds: result.sent,
        channel,
        failed: result.failed,
        followUpsCreated: followUps.length,
      },
    });

    return res.json({
      message:
        result.failed.length > 0
          ? `Requirements sent, but ${result.failed.length} could not be delivered.`
          : 'Requirements sent to lead',
      sent: result.sent.length,
      failed: result.failed,
      deliveredVia: result.deliveredVia,
      channelErrors: result.channelErrors,
      followUpsCreated: followUps.length,
      followUps,
    });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

export default router;
