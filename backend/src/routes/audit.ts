import { Router } from 'express';
import { AuthRequest, authenticate, tenantScope, requireTenant } from '../middleware/auth';
import pool from '../db/connection';

const router = Router();
router.use(authenticate);
router.use(tenantScope);
router.use(requireTenant);

router.get('/', async (req: AuthRequest, res) => {
  try {
    const tenantId = (req as any).tenantId;
    const { page = '1', limit = '50', action, entity_type } = req.query;

    let where = 'WHERE a.tenant_id = $1';
    const params: any[] = [tenantId];
    let idx = 2;

    if (action) { where += ` AND a.action = $${idx++}`; params.push(action); }
    if (entity_type) { where += ` AND a.entity_type = $${idx++}`; params.push(entity_type); }

    const offset = (parseInt(page as string) - 1) * parseInt(limit as string);
    const result = await pool.query(
      `SELECT a.*, u.first_name, u.last_name, u.email FROM audit_logs a
       LEFT JOIN users u ON a.user_id = u.id
       ${where} ORDER BY a.created_at DESC LIMIT $${idx++} OFFSET $${idx++}`,
      [...params, parseInt(limit as string), offset]
    );

    const countRes = await pool.query(`SELECT COUNT(*) FROM audit_logs a ${where}`, params);
    res.json({
      data: result.rows,
      pagination: { page: parseInt(page as string), limit: parseInt(limit as string), total: parseInt(countRes.rows[0].count) },
    });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

export default router;
