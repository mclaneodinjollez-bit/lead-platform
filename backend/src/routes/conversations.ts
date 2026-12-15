import { Router } from 'express';
import { AuthRequest, authenticate, tenantScope, requireTenant } from '../middleware/auth';
import pool from '../db/connection';
import auditLog from '../utils/audit';

const router = Router();
router.use(authenticate);
router.use(tenantScope);
router.use(requireTenant);

// List conversations
router.get('/', async (req: AuthRequest, res) => {
  try {
    const tenantId = (req as any).tenantId;
    const { status, search, page = '1', limit = '20' } = req.query;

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

    const offset = (parseInt(page as string) - 1) * parseInt(limit as string);
    const result = await pool.query(
      `SELECT c.*, l.full_name, l.phone, l.status as lead_status, l.email,
              u.first_name as assigned_first, u.last_name as assigned_last
       FROM conversations c
       JOIN leads l ON c.lead_id = l.id
       LEFT JOIN users u ON c.assigned_to = u.id
       ${where} ORDER BY c.last_message_at DESC LIMIT $${idx++} OFFSET $${idx++}`,
      [...params, parseInt(limit as string), offset]
    );

    const countRes = await pool.query(
      `SELECT COUNT(*) FROM conversations c JOIN leads l ON c.lead_id = l.id ${where}`,
      params
    );

    res.json({
      data: result.rows,
      pagination: { page: parseInt(page as string), limit: parseInt(limit as string), total: parseInt(countRes.rows[0].count) },
    });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// Get messages for a conversation
router.get('/:id/messages', async (req: AuthRequest, res) => {
  try {
    const tenantId = (req as any).tenantId;
    const id = req.params.id as string;
    const { page = '1', limit = '50' } = req.query;

    const offset = (parseInt(page as string) - 1) * parseInt(limit as string);
    const result = await pool.query(
      `SELECT m.*, u.first_name as sender_first, u.last_name as sender_last
       FROM messages m LEFT JOIN users u ON m.sent_by_user_id = u.id
       WHERE m.conversation_id = $1 AND m.tenant_id = $2
       ORDER BY m.created_at ASC LIMIT $3 OFFSET $4`,
      [id, tenantId, parseInt(limit as string), offset]
    );

    // Mark as read
    await pool.query(
      'UPDATE conversations SET unread_count = 0 WHERE id = $1 AND tenant_id = $2',
      [id, tenantId]
    );

    res.json(result.rows);
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// Send manual message
router.post('/:id/messages', async (req: AuthRequest, res) => {
  try {
    const tenantId = (req as any).tenantId;
    const id = req.params.id as string;
    const { content, message_type = 'text', media_url } = req.body;

    // Get conversation
    const convRes = await pool.query(
      'SELECT * FROM conversations WHERE id = $1 AND tenant_id = $2',
      [id, tenantId]
    );
    if (convRes.rows.length === 0) {
      return res.status(404).json({ error: 'Conversation not found' });
    }
    const conv = convRes.rows[0];

    // Save message
    const msgRes = await pool.query(
      `INSERT INTO messages (tenant_id, conversation_id, lead_id, direction, message_type, content, media_url, sent_by, sent_by_user_id)
       VALUES ($1, $2, $3, 'outbound', $4, $5, $6, 'human', $7) RETURNING *`,
      [tenantId, id, conv.lead_id, message_type, content, media_url, req.user!.id]
    );

    // Update conversation
    await pool.query(
      'UPDATE conversations SET last_message_at = NOW(), status = $1 WHERE id = $2',
      ['human', id]
    );

    // TODO: Actually send via WhatsApp API (Evolution API)
    // For now, queue it
    await pool.query(
      `INSERT INTO lead_activities (tenant_id, lead_id, activity_type, description, performed_by)
       VALUES ($1, $2, 'message_sent', $3, $4)`,
      [tenantId, conv.lead_id, `Manual message sent: ${content?.substring(0, 100)}`, req.user!.id]
    );

    res.status(201).json(msgRes.rows[0]);
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// Update conversation status
router.put('/:id', async (req: AuthRequest, res) => {
  try {
    const tenantId = (req as any).tenantId;
    const id = req.params.id as string;
    const { status, assigned_to } = req.body;

    const sets: string[] = [];
    const params: any[] = [];
    let idx = 1;

    if (status) { sets.push(`status = $${idx++}`); params.push(status); }
    if (assigned_to !== undefined) { sets.push(`assigned_to = $${idx++}`); params.push(assigned_to); }

    if (sets.length === 0) return res.status(400).json({ error: 'No fields' });

    params.push(id); params.push(tenantId);
    const result = await pool.query(
      `UPDATE conversations SET ${sets.join(', ')}, updated_at = NOW() WHERE id = $${idx++} AND tenant_id = $${idx} RETURNING *`,
      params
    );

    res.json(result.rows[0]);
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

export default router;
