import { Router } from 'express';
import { z } from 'zod';
import { AuthRequest, authenticate, tenantScope, requireTenant, requireRole, requireActiveSubscription } from '../middleware/auth';
import pool from '../db/connection';
import auditLog from '../utils/audit';
import { hashPassword } from '../utils/crypto';
import { isUuid, parseBody } from '../utils/validation';
import { assignableRoles, canManageRole, inviteStaff } from '../services/staff';

const router = Router();
router.use(authenticate);
router.use(tenantScope);
router.use(requireTenant);

// List team members in this tenant
router.get('/', async (req: AuthRequest, res) => {
  try {
    const tenantId = (req as any).tenantId;
    const result = await pool.query(
      `SELECT id, email, first_name, last_name, phone, role, is_active, last_login_at, created_at
       FROM users WHERE tenant_id = $1 ORDER BY created_at`,
      [tenantId]
    );
    res.json(result.rows);
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

const inviteSchema = z.object({
  email: z.string().trim().email().max(255),
  firstName: z.string().trim().min(1).max(100),
  lastName: z.string().trim().min(1).max(100),
  password: z.string().min(8, 'Password must be at least 8 characters').max(200),
  role: z.enum(['admin', 'sales_manager', 'sales_rep', 'viewer']).optional(),
  phone: z.string().trim().max(30).optional(),
});

router.post('/invite', requireRole('admin', 'sales_manager'), requireActiveSubscription, async (req: AuthRequest, res) => {
  const parsed = parseBody(inviteSchema, req.body);
  if (!parsed.ok) return res.status(400).json({ error: parsed.error });
  try {
    const user = await inviteStaff(
      { id: req.user!.id, role: req.user!.role, tenantId: req.user!.tenantId },
      (req as any).tenantId,
      parsed.data
    );
    res.status(201).json(user);
  } catch (err: any) {
    res.status(err.status || 500).json({ error: err.message || 'Could not invite user' });
  }
});

const updateSchema = z.object({
  firstName: z.string().trim().min(1).max(100).optional(),
  lastName: z.string().trim().min(1).max(100).optional(),
  phone: z.string().trim().max(30).nullable().optional(),
  role: z.enum(['admin', 'sales_manager', 'sales_rep', 'viewer']).optional(),
  is_active: z.boolean().optional(),
  password: z.string().min(8, 'Password must be at least 8 characters').max(200).optional(),
});

router.put('/:id', requireRole('admin', 'sales_manager'), async (req: AuthRequest, res) => {
  const id = String(req.params.id);
  if (!isUuid(id)) return res.status(404).json({ error: 'User not found' });
  const parsed = parseBody(updateSchema, req.body);
  if (!parsed.ok) return res.status(400).json({ error: parsed.error });
  const input = parsed.data;

  try {
    const tenantId = (req as any).tenantId;
    const targetRes = await pool.query(
      'SELECT id, role, is_active, email FROM users WHERE id = $1 AND tenant_id = $2',
      [id, tenantId]
    );
    const target = targetRes.rows[0];
    if (!target) return res.status(404).json({ error: 'User not found' });

    const actorRole = req.user!.role;
    if (!canManageRole(actorRole, target.role)) {
      return res.status(403).json({ error: 'You cannot modify this user.' });
    }

    if (input.role && input.role !== target.role) {
      if (!assignableRoles(actorRole).includes(input.role)) {
        return res.status(403).json({ error: 'You cannot assign that role.' });
      }
      if (id === req.user!.id) {
        return res.status(400).json({ error: 'You cannot change your own role.' });
      }
    }

    if (id === req.user!.id && input.is_active === false) {
      return res.status(400).json({ error: 'You cannot deactivate your own account.' });
    }

    // Never allow the last active administrator to be removed or demoted.
    const losingAdmin =
      target.role === 'admin' &&
      ((input.role && input.role !== 'admin') || input.is_active === false);
    if (losingAdmin) {
      const adminCount = await pool.query(
        "SELECT COUNT(*)::int AS count FROM users WHERE tenant_id = $1 AND role = 'admin' AND is_active = true AND id <> $2",
        [tenantId, id]
      );
      if ((adminCount.rows[0]?.count || 0) === 0) {
        return res.status(400).json({ error: 'At least one active administrator is required.' });
      }
    }

    const sets: string[] = [];
    const params: any[] = [];
    let idx = 1;
    const map: [string, string][] = [
      ['firstName', 'first_name'],
      ['lastName', 'last_name'],
      ['phone', 'phone'],
      ['role', 'role'],
      ['is_active', 'is_active'],
    ];
    for (const [key, column] of map) {
      const value = (input as any)[key];
      if (value !== undefined) {
        sets.push(`${column} = $${idx++}`);
        params.push(value);
      }
    }
    if (input.password) {
      sets.push(`password_hash = $${idx++}`);
      params.push(hashPassword(input.password));
    }
    if (sets.length === 0) return res.status(400).json({ error: 'No fields to update' });

    params.push(id);
    params.push(tenantId);
    const result = await pool.query(
      `UPDATE users SET ${sets.join(', ')}, updated_at = NOW()
       WHERE id = $${idx++} AND tenant_id = $${idx}
       RETURNING id, email, first_name, last_name, phone, role, is_active, last_login_at, created_at`,
      params
    );

    await auditLog({
      tenantId,
      userId: req.user!.id,
      action: input.password ? 'user.password_reset' : 'user.updated',
      entityType: 'user',
      entityId: id,
      details: { ...input, password: input.password ? 'changed' : undefined },
    });

    res.json(result.rows[0]);
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

router.delete('/:id', requireRole('admin'), async (req: AuthRequest, res) => {
  const id = String(req.params.id);
  if (!isUuid(id)) return res.status(404).json({ error: 'User not found' });
  try {
    const tenantId = (req as any).tenantId;
    if (id === req.user!.id) {
      return res.status(400).json({ error: 'You cannot delete your own account.' });
    }
    const targetRes = await pool.query(
      'SELECT id, role FROM users WHERE id = $1 AND tenant_id = $2',
      [id, tenantId]
    );
    const target = targetRes.rows[0];
    if (!target) return res.status(404).json({ error: 'User not found' });
    if (!canManageRole(req.user!.role, target.role)) {
      return res.status(403).json({ error: 'You cannot delete this user.' });
    }
    if (target.role === 'admin') {
      const adminCount = await pool.query(
        "SELECT COUNT(*)::int AS count FROM users WHERE tenant_id = $1 AND role = 'admin' AND is_active = true AND id <> $2",
        [tenantId, id]
      );
      if ((adminCount.rows[0]?.count || 0) === 0) {
        return res.status(400).json({ error: 'At least one active administrator is required.' });
      }
    }

    await pool.query('DELETE FROM users WHERE id = $1 AND tenant_id = $2', [id, tenantId]);
    await auditLog({
      tenantId,
      userId: req.user!.id,
      action: 'user.deleted',
      entityType: 'user',
      entityId: id,
      details: { role: target.role },
    });
    res.json({ message: 'User deleted' });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

export default router;
