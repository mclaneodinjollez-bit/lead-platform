import { Router } from 'express';
import { z } from 'zod';
import { AuthRequest, authenticate, tenantScope, requireTenant, requireRole } from '../middleware/auth';
import pool from '../db/connection';
import config from '../config';
import auditLog from '../utils/audit';
import { sendWhatsAppText, sendWhatsAppMedia } from '../services/delivery';
import { providerErrorMessage } from '../services/whatsapp-client';
import { isUuid, parseBody } from '../utils/validation';
import { signFileUrl } from '../utils/file-links';

const router = Router();
router.use(authenticate);
router.use(tenantScope);
router.use(requireTenant);

function boundedInt(value: any, fallback: number, min: number, max: number): number {
  const n = Number.parseInt(String(value ?? ''), 10);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(Math.max(n, min), max);
}

// List conversations
router.get('/', async (req: AuthRequest, res) => {
  try {
    const tenantId = (req as any).tenantId;
    const { status, search } = req.query;
    const page = boundedInt(req.query.page, 1, 1, 100000);
    const limit = boundedInt(req.query.limit, 20, 1, 100);

    let where = 'WHERE c.tenant_id = $1';
    const params: any[] = [tenantId];
    let idx = 2;

    if (status) {
      where += ` AND c.status = $${idx++}`;
      params.push(status);
    }
    if (search) {
      where += ` AND (l.full_name ILIKE $${idx} OR l.phone ILIKE $${idx})`;
      params.push(`%${search}%`);
      idx++;
    }

    const offset = (page - 1) * limit;
    const result = await pool.query(
      `SELECT c.*, l.full_name, l.phone, l.status as lead_status, l.email,
              u.first_name as assigned_first, u.last_name as assigned_last
       FROM conversations c
       JOIN leads l ON c.lead_id = l.id
       LEFT JOIN users u ON c.assigned_to = u.id
       ${where} ORDER BY c.last_message_at DESC NULLS LAST, c.created_at DESC LIMIT $${idx++} OFFSET $${idx++}`,
      [...params, limit, offset]
    );

    const countRes = await pool.query(
      `SELECT COUNT(*) FROM conversations c JOIN leads l ON c.lead_id = l.id ${where}`,
      params
    );

    res.json({
      data: result.rows,
      pagination: { page, limit, total: parseInt(countRes.rows[0].count) },
    });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// Get single conversation (with lead info) so the chat page works even if the
// conversation is not on the first page of the list.
router.get('/:id', async (req: AuthRequest, res) => {
  try {
    const tenantId = (req as any).tenantId;
    const id = String(req.params.id);
    if (!isUuid(id)) return res.status(404).json({ error: 'Conversation not found' });

    const result = await pool.query(
      `SELECT c.*, l.full_name, l.phone, l.email, l.status as lead_status, l.opted_out, l.product_interest,
              u.first_name as assigned_first, u.last_name as assigned_last
       FROM conversations c
       JOIN leads l ON c.lead_id = l.id
       LEFT JOIN users u ON c.assigned_to = u.id
       WHERE c.id = $1 AND c.tenant_id = $2`,
      [id, tenantId]
    );
    if (result.rows.length === 0) return res.status(404).json({ error: 'Conversation not found' });
    res.json(result.rows[0]);
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// Get messages for a conversation. Newest page first; each page is returned in
// chronological order and clients can request older pages with ?page=2.
router.get('/:id/messages', async (req: AuthRequest, res) => {
  try {
    const tenantId = (req as any).tenantId;
    const id = String(req.params.id);
    if (!isUuid(id)) return res.status(404).json({ error: 'Conversation not found' });
    const page = boundedInt(req.query.page, 1, 1, 100000);
    const limit = boundedInt(req.query.limit, 50, 1, 100);
    const offset = (page - 1) * limit;

    const convRes = await pool.query(
      'SELECT id FROM conversations WHERE id = $1 AND tenant_id = $2',
      [id, tenantId]
    );
    if (convRes.rows.length === 0) return res.status(404).json({ error: 'Conversation not found' });

    const result = await pool.query(
      `SELECT m.*, u.first_name as sender_first, u.last_name as sender_last
       FROM messages m LEFT JOIN users u ON m.sent_by_user_id = u.id
       WHERE m.conversation_id = $1 AND m.tenant_id = $2
       ORDER BY m.created_at DESC, m.id DESC
       LIMIT $3 OFFSET $4`,
      [id, tenantId, limit + 1, offset]
    );

    // The query fetches newest-first plus one extra row to detect older pages.
    // Drop that extra (oldest) row, then reverse the page into chat order.
    const hasMore = result.rows.length > limit;
    const pageRows = result.rows.slice(0, limit).reverse();

    // Mark as read
    await pool.query(
      'UPDATE conversations SET unread_count = 0 WHERE id = $1 AND tenant_id = $2',
      [id, tenantId]
    );

    res.json({
      data: pageRows,
      pagination: { page, limit, hasMore },
    });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

const manualMessageSchema = z.object({
  content: z.string().max(4096).optional().default(''),
  message_type: z.enum(['text', 'image', 'document']).optional().default('text'),
  media_url: z.string().trim().max(2048).optional(),
  filename: z.string().trim().max(255).optional(),
});

const INTERNAL_FILE_PATH_RE = /^\/api\/files\/[0-9a-fA-F-]{36}$/;

// Accept either a public http(s) link or an uploaded file path. Internal uploads
// are signed and made absolute so WhatsApp can fetch them without a login.
function resolveMediaUrl(value: string): string {
  const raw = String(value || '').trim();
  if (/^https?:\/\//i.test(raw)) {
    const url = new URL(raw);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') {
      throw new Error('media_url must be a public http(s) link.');
    }
    return url.toString();
  }
  if (INTERNAL_FILE_PATH_RE.test(raw)) {
    const base = (config.baseUrl || '').replace(/\/$/, '');
    if (!base) throw new Error('BASE_URL is not set, so the attachment cannot be fetched.');
    return signFileUrl(raw, base, 3600);
  }
  throw new Error('media_url must be a public http(s) link or an uploaded file path.');
}

// Send a manual message from staff. The message is delivered through the
// configured WhatsApp provider first and only saved when the provider accepts it.
router.post('/:id/messages', requireRole('admin', 'sales_manager', 'sales_rep'), async (req: AuthRequest, res) => {
  const id = String(req.params.id);
  if (!isUuid(id)) return res.status(404).json({ error: 'Conversation not found' });
  const parsed = parseBody(manualMessageSchema, req.body);
  if (!parsed.ok) return res.status(400).json({ error: parsed.error });
  const { content, message_type, media_url, filename } = parsed.data;
  const text = content.trim();

  try {
    const tenantId = (req as any).tenantId;
    const convRes = await pool.query(
      'SELECT * FROM conversations WHERE id = $1 AND tenant_id = $2',
      [id, tenantId]
    );
    if (convRes.rows.length === 0) return res.status(404).json({ error: 'Conversation not found' });
    const conv = convRes.rows[0];

    const leadRes = await pool.query(
      'SELECT * FROM leads WHERE id = $1 AND tenant_id = $2',
      [conv.lead_id, tenantId]
    );
    const lead = leadRes.rows[0];
    if (!lead) return res.status(404).json({ error: 'Lead not found' });
    if (lead.opted_out) {
      return res.status(400).json({
        error: 'This lead has opted out of messages. They must reply START before you can message them again.',
      });
    }
    if (!lead.phone) return res.status(400).json({ error: 'This lead has no phone number.' });

    if (message_type === 'text' && !text) {
      return res.status(400).json({ error: 'Message cannot be empty.' });
    }
    if (message_type !== 'text') {
      if (!media_url) return res.status(400).json({ error: 'media_url is required for attachments.' });
      let valid = /^https?:\/\//i.test(media_url) || INTERNAL_FILE_PATH_RE.test(media_url);
      if (valid && /^https?:\/\//i.test(media_url)) {
        try {
          const url = new URL(media_url);
          valid = url.protocol === 'http:' || url.protocol === 'https:';
        } catch {
          valid = false;
        }
      }
      if (!valid) {
        return res.status(400).json({ error: 'media_url must be a public http(s) link or an uploaded file path.' });
      }
    }

    let message: any;
    try {
      if (message_type === 'text') {
        const sent = await sendWhatsAppText(tenantId, lead, text, {
          conversationId: conv.id,
          sentBy: 'human',
          userId: req.user!.id,
        });
        message = sent.message;
      } else {
        let url: string;
        try {
          url = resolveMediaUrl(media_url!);
        } catch (err: any) {
          return res.status(400).json({ error: err.message || 'Invalid media_url.' });
        }
        const sent = await sendWhatsAppMedia(
          tenantId,
          lead,
          {
            url,
            type: message_type,
            caption: text || undefined,
            filename: filename || undefined,
            content: text || (message_type === 'image' ? '[Image]' : `[Document${filename ? `: ${filename}` : ''}]`),
          },
          { conversationId: conv.id, sentBy: 'human', userId: req.user!.id }
        );
        message = sent.message;
      }
    } catch (sendErr: any) {
      return res.status(502).json({
        error: 'Message was not sent',
        detail: providerErrorMessage(sendErr),
      });
    }

    // Replying manually takes the conversation over from the bot.
    await pool.query(
      `UPDATE conversations
       SET status = 'human', assigned_to = COALESCE(assigned_to, $3), updated_at = NOW()
       WHERE id = $1 AND tenant_id = $2`,
      [id, tenantId, req.user!.id]
    );

    await pool.query(
      `INSERT INTO lead_activities (tenant_id, lead_id, activity_type, description, performed_by)
       VALUES ($1, $2, 'message_sent', $3, $4)`,
      [tenantId, conv.lead_id, `Manual message sent: ${(text || message_type).substring(0, 100)}`, req.user!.id]
    );
    await pool.query('UPDATE leads SET last_activity_at = NOW() WHERE id = $1 AND tenant_id = $2', [conv.lead_id, tenantId]);

    await auditLog({
      tenantId,
      userId: req.user!.id,
      action: 'conversation.message_sent',
      entityType: 'conversation',
      entityId: id,
      details: { messageType: message_type },
    });

    res.status(201).json(message);
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

const updateConversationSchema = z.object({
  status: z.enum(['open', 'closed', 'pending', 'bot', 'human']).optional(),
  assigned_to: z.string().uuid().nullable().optional(),
});

// Update conversation status (take over as human / return to bot) or assignment.
router.put('/:id', requireRole('admin', 'sales_manager', 'sales_rep'), async (req: AuthRequest, res) => {
  const id = String(req.params.id);
  if (!isUuid(id)) return res.status(404).json({ error: 'Conversation not found' });
  const parsed = parseBody(updateConversationSchema, req.body);
  if (!parsed.ok) return res.status(400).json({ error: parsed.error });
  const { status, assigned_to } = parsed.data;

  try {
    const tenantId = (req as any).tenantId;
    const sets: string[] = [];
    const params: any[] = [];
    let idx = 1;

    if (status) {
      sets.push(`status = $${idx++}`);
      params.push(status);
    }
    if (assigned_to !== undefined) {
      if (assigned_to) {
        const userRes = await pool.query(
          'SELECT id FROM users WHERE id = $1 AND tenant_id = $2',
          [assigned_to, tenantId]
        );
        if (userRes.rows.length === 0) {
          return res.status(400).json({ error: 'Assigned user not found in this workspace.' });
        }
      }
      sets.push(`assigned_to = $${idx++}`);
      params.push(assigned_to);
    }

    if (sets.length === 0) return res.status(400).json({ error: 'No fields to update' });

    params.push(id);
    params.push(tenantId);
    const result = await pool.query(
      `UPDATE conversations SET ${sets.join(', ')}, updated_at = NOW()
       WHERE id = $${idx++} AND tenant_id = $${idx} RETURNING *`,
      params
    );
    if (result.rows.length === 0) return res.status(404).json({ error: 'Conversation not found' });

    await auditLog({
      tenantId,
      userId: req.user!.id,
      action: 'conversation.updated',
      entityType: 'conversation',
      entityId: id,
      details: { status, assigned_to },
    });

    res.json(result.rows[0]);
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

export default router;
