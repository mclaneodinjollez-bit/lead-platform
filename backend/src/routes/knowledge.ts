import { Router } from 'express';
import { z } from 'zod';
import { AuthRequest, authenticate, tenantScope, requireTenant, requireRole } from '../middleware/auth';
import pool from '../db/connection';
import auditLog from '../utils/audit';
import { isUuid, parseBody } from '../utils/validation';

const router = Router();
router.use(authenticate);
router.use(tenantScope);
router.use(requireTenant);

const knowledgeSchema = z.object({
  title: z.string().trim().min(1, 'Title is required').max(150),
  category: z.string().trim().max(50).optional(),
  content: z.string().trim().min(1, 'Content is required').max(5000),
  is_active: z.boolean().optional(),
  sort_order: z.coerce.number().int().min(0).max(10000).optional(),
});

// List approved knowledge for this business (any staff role may view).
router.get('/', async (req: AuthRequest, res) => {
  try {
    const tenantId = (req as any).tenantId;
    const result = await pool.query(
      'SELECT * FROM knowledge_items WHERE tenant_id = $1 ORDER BY sort_order, created_at',
      [tenantId]
    );
    res.json(result.rows);
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

router.post('/', requireRole('admin', 'sales_manager'), async (req: AuthRequest, res) => {
  const parsed = parseBody(knowledgeSchema, req.body);
  if (!parsed.ok) return res.status(400).json({ error: parsed.error });
  try {
    const tenantId = (req as any).tenantId;
    const d = parsed.data;
    const result = await pool.query(
      `INSERT INTO knowledge_items (tenant_id, title, category, content, is_active, sort_order)
       VALUES ($1, $2, $3, $4, $5, $6) RETURNING *`,
      [tenantId, d.title, d.category || null, d.content, d.is_active !== false, d.sort_order ?? 0]
    );
    await auditLog({ tenantId, userId: req.user!.id, action: 'knowledge.created', entityType: 'knowledge_item', entityId: result.rows[0].id });
    res.status(201).json(result.rows[0]);
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

router.put('/:id', requireRole('admin', 'sales_manager'), async (req: AuthRequest, res) => {
  const id = String(req.params.id);
  if (!isUuid(id)) return res.status(404).json({ error: 'Knowledge item not found' });
  const parsed = parseBody(knowledgeSchema, req.body);
  if (!parsed.ok) return res.status(400).json({ error: parsed.error });
  try {
    const tenantId = (req as any).tenantId;
    const d = parsed.data;
    const result = await pool.query(
      `UPDATE knowledge_items
       SET title = $1, category = $2, content = $3, is_active = $4, sort_order = $5, updated_at = NOW()
       WHERE id = $6 AND tenant_id = $7 RETURNING *`,
      [d.title, d.category || null, d.content, d.is_active !== false, d.sort_order ?? 0, id, tenantId]
    );
    if (result.rows.length === 0) return res.status(404).json({ error: 'Knowledge item not found' });
    await auditLog({ tenantId, userId: req.user!.id, action: 'knowledge.updated', entityType: 'knowledge_item', entityId: id });
    res.json(result.rows[0]);
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

router.delete('/:id', requireRole('admin', 'sales_manager'), async (req: AuthRequest, res) => {
  const id = String(req.params.id);
  if (!isUuid(id)) return res.status(404).json({ error: 'Knowledge item not found' });
  try {
    const tenantId = (req as any).tenantId;
    const result = await pool.query(
      'DELETE FROM knowledge_items WHERE id = $1 AND tenant_id = $2 RETURNING id',
      [id, tenantId]
    );
    if (result.rows.length === 0) return res.status(404).json({ error: 'Knowledge item not found' });
    await auditLog({ tenantId, userId: req.user!.id, action: 'knowledge.deleted', entityType: 'knowledge_item', entityId: id });
    res.json({ message: 'Knowledge item deleted' });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

export default router;
