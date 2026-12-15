import { Router, Response, NextFunction } from 'express';
import pool from '../db/connection';
import { AuthRequest, authenticate } from '../middleware/auth';
import { verifyFilePath } from '../utils/file-links';

const router = Router();

const INLINE_IMAGE_TYPES = new Set(['image/jpeg', 'image/png', 'image/gif', 'image/webp']);
const KNOWN_FILE_TYPES = new Set([
  ...INLINE_IMAGE_TYPES,
  'application/pdf',
  'text/plain',
  'text/csv',
  'application/rtf',
  'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.ms-excel',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/vnd.ms-powerpoint',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  'application/zip',
  'application/x-zip-compressed',
]);

// A file can be fetched either with a valid expiring signature (public links used
// by WhatsApp/email) or by a logged-in member of the same workspace.
async function allowSignedOrAuthenticated(req: AuthRequest, res: Response, next: NextFunction) {
  const id = String(req.params.id || '');
  if (verifyFilePath(id, req.query.exp, req.query.sig)) {
    (req as any).fileSigned = true;
    return next();
  }
  return authenticate(req, res, () => next());
}

// Serve a file saved in the database.
router.get('/:id', allowSignedOrAuthenticated, async (req: AuthRequest, res) => {
  try {
    const id = String(req.params.id);
    if (!/^[0-9a-fA-F-]{36}$/.test(id)) {
      return res.status(404).json({ error: 'Not found' });
    }
    const result = await pool.query('SELECT tenant_id, name, mime_type, data FROM file_blobs WHERE id = $1', [id]);
    if (result.rows.length === 0) return res.status(404).json({ error: 'Not found' });

    const file = result.rows[0];
    if (!(req as any).fileSigned) {
      const user = req.user!;
      if (user.role !== 'super_admin' && user.tenantId !== file.tenant_id) {
        return res.status(404).json({ error: 'Not found' });
      }
    }

    const storedMime = String(file.mime_type || '').toLowerCase();
    const mime = KNOWN_FILE_TYPES.has(storedMime) ? storedMime : 'application/octet-stream';
    const inline = INLINE_IMAGE_TYPES.has(mime);
    const safeName = String(file.name || 'file').replace(/["\\\r\n]/g, '').slice(0, 200) || 'file';
    const encodedName = encodeURIComponent(safeName);

    res.setHeader('Content-Type', mime);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Disposition', `${inline ? 'inline' : 'attachment'}; filename="${safeName}"; filename*=UTF-8''${encodedName}`);
    res.setHeader('Cache-Control', 'private, max-age=3600');
    if (inline) {
      res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
    }
    res.send(file.data);
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

export default router;
