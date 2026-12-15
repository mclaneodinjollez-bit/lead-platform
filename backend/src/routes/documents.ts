import { Router } from 'express';
import { AuthRequest, authenticate, tenantScope, requireTenant } from '../middleware/auth';
import pool from '../db/connection';
import multer from 'multer';
import config from '../config';

const router = Router();
router.use(authenticate);
router.use(tenantScope);
router.use(requireTenant);

// Files are held in memory and saved in the database, so no disk is needed.
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: config.maxFileSize } });

router.get('/', async (req: AuthRequest, res) => {
  try {
    const tenantId = (req as any).tenantId;
    const result = await pool.query('SELECT * FROM documents WHERE tenant_id = $1 ORDER BY created_at DESC', [tenantId]);
    res.json(result.rows);
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

router.post('/upload', upload.single('file'), async (req: AuthRequest, res) => {
  try {
    const tenantId = (req as any).tenantId;
    if (!req.file) return res.status(400).json({ error: 'No file uploaded' });

    const blob = await pool.query(
      `INSERT INTO file_blobs (tenant_id, name, mime_type, file_size, data)
       VALUES ($1, $2, $3, $4, $5) RETURNING id`,
      [tenantId, req.file.originalname, req.file.mimetype, req.file.size, req.file.buffer]
    );

    const result = await pool.query(
      `INSERT INTO documents (tenant_id, name, file_path, file_url, file_size, mime_type, uploaded_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING *`,
      [tenantId, req.file.originalname, null, `/api/files/${blob.rows[0].id}`, req.file.size, req.file.mimetype, req.user!.id]
    );
    res.status(201).json(result.rows[0]);
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

router.delete('/:id', async (req: AuthRequest, res) => {
  try {
    const tenantId = (req as any).tenantId;
    const id = req.params.id as string;
    const result = await pool.query('DELETE FROM documents WHERE id = $1 AND tenant_id = $2 RETURNING file_url', [id, tenantId]);
    if (result.rows.length === 0) return res.status(404).json({ error: 'Not found' });
    // Delete the stored bytes too
    const match = String(result.rows[0].file_url || '').match(/^\/api\/files\/([0-9a-fA-F-]{36})$/);
    if (match) {
      await pool.query('DELETE FROM file_blobs WHERE id = $1 AND tenant_id = $2', [match[1], tenantId]);
    }
    res.json({ message: 'Deleted' });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

export default router;
