import { Router } from 'express';
import pool from '../db/connection';

const router = Router();

// Serve a file saved in the database.
// Public on purpose: WhatsApp and mail providers fetch these links.
router.get('/:id', async (req, res) => {
  try {
    const id = String(req.params.id);
    if (!/^[0-9a-fA-F-]{36}$/.test(id)) {
      return res.status(404).json({ error: 'Not found' });
    }
    const result = await pool.query('SELECT name, mime_type, data FROM file_blobs WHERE id = $1', [id]);
    if (result.rows.length === 0) return res.status(404).json({ error: 'Not found' });

    const file = result.rows[0];
    const safeName = String(file.name || 'file').replace(/["\\\r\n]/g, '');
    res.setHeader('Content-Type', file.mime_type || 'application/octet-stream');
    res.setHeader('Content-Disposition', `inline; filename="${safeName}"`);
    res.setHeader('Cache-Control', 'public, max-age=86400');
    res.send(file.data);
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

export default router;
