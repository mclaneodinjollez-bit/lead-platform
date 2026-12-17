import { Router } from 'express';
import { z } from 'zod';
import multer from 'multer';
import { AuthRequest, authenticate, tenantScope, requireTenant, requireRole, requireActiveSubscription } from '../middleware/auth';
import pool from '../db/connection';
import auditLog from '../utils/audit';
import { isUuid, parseBody } from '../utils/validation';
import { uploadError } from '../utils/files';
import { signFilePath } from '../utils/file-links';
import { getTenantSettings } from '../services/tenant-settings';
import { understandMedia, type MediaKind } from '../services/media-understanding';
import { indexAllKnowledge, indexingStatus, indexKnowledgeItem } from '../services/knowledge-retrieval';

const router = Router();
router.use(authenticate);
router.use(tenantScope);
router.use(requireTenant);

// Knowledge files (PDF, images, video, audio, docs) are stored as blobs like
// other uploads; 25MB cap for media.
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 25 * 1024 * 1024 } });

function withDownloadUrl(row: any) {
  return {
    ...row,
    download_url: row.file_id ? signFilePath(`/api/files/${row.file_id}`, 7 * 24 * 3600) : null,
  };
}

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
    res.json(result.rows.map(withDownloadUrl));
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

router.post('/', requireRole('admin', 'sales_manager'), requireActiveSubscription, async (req: AuthRequest, res) => {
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
    const settings = (await getTenantSettings(tenantId).catch(() => ({}))) || {};
    await indexKnowledgeItem(tenantId, result.rows[0], settings).catch(() => {});
    res.status(201).json(result.rows[0]);
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// Upload a knowledge file (PDF, image, video, audio, document).
// The optional notes text tells the assistant what the file contains.
router.post('/upload', requireRole('admin', 'sales_manager'), requireActiveSubscription, upload.single('file'), async (req: AuthRequest, res) => {
  try {
    const tenantId = (req as any).tenantId;
    if (!req.file) return res.status(400).json({ error: 'No file uploaded' });
    const invalid = uploadError(req.file);
    if (invalid) return res.status(400).json({ error: invalid });

    const title = String(req.body?.title || '').trim().slice(0, 150) || req.file.originalname.replace(/\.[^.]+$/, '').slice(0, 150);
    const category = String(req.body?.category || '').trim().slice(0, 50) || null;
    const notes = String(req.body?.content || '').trim().slice(0, 5000);
    const isActive = String(req.body?.is_active || 'true') !== 'false';

    const blob = await pool.query(
      `INSERT INTO file_blobs (tenant_id, name, mime_type, file_size, data)
       VALUES ($1, $2, $3, $4, $5) RETURNING id`,
      [tenantId, req.file.originalname, req.file.mimetype, req.file.size, req.file.buffer]
    );

    // Extract the file's content so the assistant can answer from it:
    // PDF/DOCX/text parsed locally, audio transcribed, images described.
    let extracted: string | null = null;
    try {
      const mime = String(req.file.mimetype || '');
      const kind: MediaKind = mime.startsWith('image/')
        ? 'image'
        : mime.startsWith('audio/')
          ? 'audio'
          : mime === 'application/pdf' || mime.startsWith('text/') || mime.includes('wordprocessingml')
            ? 'document'
            : 'other';
      if (kind !== 'other') {
        const settings = (await getTenantSettings(tenantId)) || {};
        extracted = await understandMedia(
          { buffer: req.file.buffer, mimeType: mime, fileName: req.file.originalname, kind },
          settings
        );
      }
    } catch (err) {
      console.error('Knowledge file extraction failed:', err);
    }

    const content =
      [notes, extracted].filter(Boolean).join('\n\n').slice(0, 20000) ||
      `Uploaded ${req.file.mimetype || 'file'} named "${req.file.originalname}". The assistant may reference this file when relevant.`;

    const result = await pool.query(
      `INSERT INTO knowledge_items (tenant_id, title, category, content, is_active, kind, file_id, file_name, mime_type)
       VALUES ($1, $2, $3, $4, $5, 'file', $6, $7, $8) RETURNING *`,
      [tenantId, title, category, content, isActive, blob.rows[0].id, req.file.originalname, req.file.mimetype]
    );
    await auditLog({
      tenantId,
      userId: req.user!.id,
      action: 'knowledge.file_uploaded',
      entityType: 'knowledge_item',
      entityId: result.rows[0].id,
      details: { file_name: req.file.originalname, mime_type: req.file.mimetype },
    });
    await indexKnowledgeItem(tenantId, result.rows[0], { ai_provider: '', ai_api_key: '' }).catch(() => {});
    res.status(201).json(withDownloadUrl(result.rows[0]));
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

router.put('/:id', requireRole('admin', 'sales_manager'), requireActiveSubscription, async (req: AuthRequest, res) => {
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
    const settings = (await getTenantSettings(tenantId).catch(() => ({}))) || {};
    await indexKnowledgeItem(tenantId, result.rows[0], settings).catch(() => {});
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
    const found = await pool.query('SELECT file_id FROM knowledge_items WHERE id = $1 AND tenant_id = $2', [id, tenantId]);
    if (found.rows.length === 0) return res.status(404).json({ error: 'Knowledge item not found' });
    await pool.query('DELETE FROM knowledge_items WHERE id = $1 AND tenant_id = $2', [id, tenantId]);
    const fileId = found.rows[0].file_id;
    if (fileId) {
      await pool.query('DELETE FROM file_blobs WHERE id = $1 AND tenant_id = $2', [fileId, tenantId]).catch(() => {});
    }
    await pool.query('DELETE FROM knowledge_chunks WHERE tenant_id = $1 AND knowledge_item_id = $2', [tenantId, id]).catch(() => {});
    await auditLog({ tenantId, userId: req.user!.id, action: 'knowledge.deleted', entityType: 'knowledge_item', entityId: id });
    res.json({ message: 'Knowledge item deleted' });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// Stage 4: chunk/embedding index status and manual rebuild.
router.get('/index/status', async (req: AuthRequest, res) => {
  try {
    const tenantId = (req as any).tenantId;
    res.json(await indexingStatus(tenantId));
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

router.post('/reindex', requireRole('admin', 'sales_manager'), async (req: AuthRequest, res) => {
  try {
    const tenantId = (req as any).tenantId;
    const settings = (await getTenantSettings(tenantId).catch(() => ({}))) || {};
    const summary = await indexAllKnowledge(tenantId, settings);
    await auditLog({ tenantId, userId: req.user!.id, action: 'knowledge.reindexed', entityType: 'knowledge_item', details: summary });
    res.json({ ok: true, ...summary, status: await indexingStatus(tenantId) });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

export default router;
