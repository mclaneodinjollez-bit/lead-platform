import { Router } from 'express';
import { z } from 'zod';
import { AuthRequest, authenticate } from '../middleware/auth';
import pool from '../db/connection';
import { hashPassword, verifyPassword } from '../utils/crypto';
import jwt from 'jsonwebtoken';
import config from '../config';
import auditLog from '../utils/audit';
import { parseBody } from '../utils/validation';
import { inviteStaff } from '../services/staff';

const router = Router();

const registerSchema = z.object({
  email: z.string().trim().email().max(255),
  password: z.string().min(8, 'Password must be at least 8 characters').max(200),
  firstName: z.string().trim().min(1).max(100),
  lastName: z.string().trim().min(1).max(100),
  businessName: z.string().trim().min(2).max(255),
  businessSlug: z
    .string()
    .trim()
    .max(100)
    .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, 'Use lowercase letters, numbers and hyphens')
    .optional()
    .or(z.literal('')),
});

function signToken(user: any) {
  return jwt.sign(
    {
      id: user.id,
      tenantId: user.tenant_id,
      email: user.email,
      role: user.role,
      firstName: user.first_name,
      lastName: user.last_name,
    },
    config.jwtSecret,
    { expiresIn: config.jwtExpiresIn as any }
  );
}

// Public setup status: the Register page only works for the very first account.
router.get('/setup-status', async (_req, res) => {
  try {
    const result = await pool.query('SELECT COUNT(*)::int AS count FROM users');
    res.json({ needsSetup: (result.rows[0]?.count || 0) === 0 });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// Register the first super admin and business (setup wizard).
// After the first account exists, registration is closed and staff must be invited.
router.post('/register', async (req, res) => {
  const parsed = parseBody(registerSchema, req.body);
  if (!parsed.ok) return res.status(400).json({ error: parsed.error });
  const { password, firstName, lastName, businessName } = parsed.data;
  const email = parsed.data.email.toLowerCase();

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    // Lock the users table so two simultaneous setup requests cannot both create a tenant.
    await client.query('LOCK TABLE users IN EXCLUSIVE MODE');

    const userCount = await client.query('SELECT COUNT(*)::int AS count FROM users');
    if ((userCount.rows[0]?.count || 0) > 0) {
      await client.query('ROLLBACK');
      return res.status(403).json({
        error: 'Registration is closed. Ask an administrator to send you an invitation.',
      });
    }

    const baseSlug = (parsed.data.businessSlug || businessName)
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '')
      .slice(0, 80) || 'business';
    let slug = baseSlug;
    for (let attempt = 0; attempt < 20; attempt += 1) {
      const clash = await client.query('SELECT 1 FROM tenants WHERE slug = $1', [slug]);
      if (clash.rows.length === 0) break;
      slug = `${baseSlug}-${attempt + 2}`;
    }

    const tenantRes = await client.query(
      'INSERT INTO tenants (name, slug) VALUES ($1, $2) RETURNING id',
      [businessName, slug]
    );
    const tenantId = tenantRes.rows[0].id;

    await client.query('INSERT INTO tenant_settings (tenant_id) VALUES ($1)', [tenantId]);

    const passwordHash = hashPassword(password);
    const userRes = await client.query(
      `INSERT INTO users (tenant_id, email, password_hash, first_name, last_name, role)
       VALUES ($1, $2, $3, $4, $5, 'super_admin')
       RETURNING id, email, first_name, last_name, role, tenant_id`,
      [tenantId, email, passwordHash, firstName, lastName]
    );

    await client.query('COMMIT');

    const user = userRes.rows[0];
    const token = signToken(user);

    await auditLog({
      tenantId: user.tenant_id,
      userId: user.id,
      action: 'user.registered',
      entityType: 'user',
      entityId: user.id,
      details: { email, role: user.role, isFirst: true },
    });

    res.status(201).json({
      token,
      user: {
        id: user.id,
        email: user.email,
        firstName: user.first_name,
        lastName: user.last_name,
        role: user.role,
        tenantId: user.tenant_id,
      },
    });
  } catch (err: any) {
    await client.query('ROLLBACK').catch(() => {});
    if (err?.code === '23505') {
      return res.status(409).json({ error: 'That email or business slug is already in use.' });
    }
    console.error('Registration error:', err);
    res.status(500).json({ error: err.message || 'Registration failed' });
  } finally {
    client.release();
  }
});

const loginSchema = z.object({
  email: z.string().trim().email().max(255),
  password: z.string().min(1).max(200),
});

// Login
router.post('/login', async (req, res) => {
  try {
    const parsed = parseBody(loginSchema, req.body);
    if (!parsed.ok) return res.status(400).json({ error: parsed.error });
    const email = parsed.data.email.toLowerCase();

    const result = await pool.query(
      `SELECT id, tenant_id, email, password_hash, first_name, last_name, role, is_active FROM users WHERE LOWER(email) = $1`,
      [email]
    );

    if (result.rows.length === 0) {
      return res.status(401).json({ error: 'Invalid credentials' });
    }

    const user = result.rows[0];
    if (!user.is_active) {
      return res.status(403).json({ error: 'Account disabled' });
    }

    if (!verifyPassword(parsed.data.password, user.password_hash)) {
      return res.status(401).json({ error: 'Invalid credentials' });
    }

    await pool.query('UPDATE users SET last_login_at = NOW() WHERE id = $1', [user.id]);

    const token = signToken(user);

    await auditLog({
      tenantId: user.tenant_id,
      userId: user.id,
      action: 'user.login',
      entityType: 'user',
      entityId: user.id,
    });

    res.json({
      token,
      user: {
        id: user.id,
        email: user.email,
        firstName: user.first_name,
        lastName: user.last_name,
        role: user.role,
        tenantId: user.tenant_id,
      },
    });
  } catch (err: any) {
    console.error('Login error:', err);
    res.status(500).json({ error: err.message || 'Login failed' });
  }
});

// Get current user
router.get('/me', authenticate, async (req: AuthRequest, res) => {
  try {
    const result = await pool.query(
      `SELECT u.id, u.tenant_id, u.email, u.first_name, u.last_name, u.role, u.phone, u.is_active, u.last_login_at,
              t.name as tenant_name, t.slug as tenant_slug, t.logo_url, t.primary_color
       FROM users u LEFT JOIN tenants t ON u.tenant_id = t.id WHERE u.id = $1`,
      [req.user!.id]
    );
    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'User not found' });
    }
    res.json(result.rows[0]);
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

// Invite staff (kept for backwards compatibility; /api/users/invite is the main route)
router.post('/invite', authenticate, async (req: AuthRequest, res) => {
  const parsed = parseBody(inviteSchema, req.body);
  if (!parsed.ok) return res.status(400).json({ error: parsed.error });
  try {
    const user = await inviteStaff(
      { id: req.user!.id, role: req.user!.role, tenantId: req.user!.tenantId },
      req.user!.tenantId,
      parsed.data
    );
    res.status(201).json(user);
  } catch (err: any) {
    res.status(err.status || 500).json({ error: err.message || 'Could not invite user' });
  }
});

export default router;
