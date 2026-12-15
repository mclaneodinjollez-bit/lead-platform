import { Router } from 'express';
import { AuthRequest, authenticate } from '../middleware/auth';
import pool from '../db/connection';
import { hashPassword, verifyPassword } from '../utils/crypto';
import jwt from 'jsonwebtoken';
import config from '../config';
import auditLog from '../utils/audit';

const router = Router();

// Register first admin (setup wizard)
router.post('/register', async (req, res) => {
  try {
    const { email, password, firstName, lastName, businessName, businessSlug } = req.body;

    if (!email || !password || !firstName || !lastName || !businessName) {
      return res.status(400).json({ error: 'Missing required fields' });
    }

    // Check if any users exist (first registration creates super_admin + tenant)
    const userCount = await pool.query('SELECT COUNT(*) FROM users');
    const isFirst = parseInt(userCount.rows[0].count) === 0;

    // Check email uniqueness
    const existing = await pool.query('SELECT id FROM users WHERE email = $1', [email]);
    if (existing.rows.length > 0) {
      return res.status(409).json({ error: 'Email already registered' });
    }

    const client = await pool.connect();
    try {
      await client.query('BEGIN');

      let tenantId: string | null = null;

      if (isFirst) {
        // Create tenant
        const slug = businessSlug || businessName.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
        const tenantRes = await client.query(
          `INSERT INTO tenants (name, slug) VALUES ($1, $2) RETURNING id`,
          [businessName, slug]
        );
        tenantId = tenantRes.rows[0].id;

        // Create tenant settings
        await client.query(
          `INSERT INTO tenant_settings (tenant_id) VALUES ($1)`,
          [tenantId]
        );
      }

      // Create user
      const passwordHash = hashPassword(password);
      const role = isFirst ? 'super_admin' : 'admin';
      const userRes = await client.query(
        `INSERT INTO users (tenant_id, email, password_hash, first_name, last_name, role)
         VALUES ($1, $2, $3, $4, $5, $6) RETURNING id, email, first_name, last_name, role, tenant_id`,
        [tenantId, email, passwordHash, firstName, lastName, role]
      );

      await client.query('COMMIT');

      const user = userRes.rows[0];
      const token = jwt.sign(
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

      await auditLog({
        tenantId: user.tenant_id,
        userId: user.id,
        action: 'user.registered',
        entityType: 'user',
        entityId: user.id,
        details: { email, role: user.role, isFirst },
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
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  } catch (err: any) {
    console.error('Registration error:', err);
    res.status(500).json({ error: err.message || 'Registration failed' });
  }
});

// Login
router.post('/login', async (req, res) => {
  try {
    const { email, password } = req.body;
    if (!email || !password) {
      return res.status(400).json({ error: 'Email and password required' });
    }

    const result = await pool.query(
      `SELECT id, tenant_id, email, password_hash, first_name, last_name, role, is_active FROM users WHERE email = $1`,
      [email]
    );

    if (result.rows.length === 0) {
      return res.status(401).json({ error: 'Invalid credentials' });
    }

    const user = result.rows[0];
    if (!user.is_active) {
      return res.status(403).json({ error: 'Account disabled' });
    }

    if (!verifyPassword(password, user.password_hash)) {
      return res.status(401).json({ error: 'Invalid credentials' });
    }

    await pool.query('UPDATE users SET last_login_at = NOW() WHERE id = $1', [user.id]);

    const token = jwt.sign(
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

// Invite staff (admin only)
router.post('/invite', authenticate, async (req: AuthRequest, res) => {
  try {
    if (!['super_admin', 'admin', 'sales_manager'].includes(req.user!.role)) {
      return res.status(403).json({ error: 'Insufficient permissions' });
    }
    const { email, firstName, lastName, role, password } = req.body;
    if (!email || !firstName || !lastName || !password) {
      return res.status(400).json({ error: 'Missing required fields' });
    }

    const existing = await pool.query('SELECT id FROM users WHERE email = $1', [email]);
    if (existing.rows.length > 0) {
      return res.status(409).json({ error: 'Email already registered' });
    }

    const passwordHash = hashPassword(password);
    const userRole = role || 'sales_rep';
    const result = await pool.query(
      `INSERT INTO users (tenant_id, email, password_hash, first_name, last_name, role)
       VALUES ($1, $2, $3, $4, $5, $6) RETURNING id, email, first_name, last_name, role, tenant_id`,
      [req.user!.tenantId, email, passwordHash, firstName, lastName, userRole]
    );

    await auditLog({
      tenantId: req.user!.tenantId,
      userId: req.user!.id,
      action: 'user.invited',
      entityType: 'user',
      entityId: result.rows[0].id,
      details: { email, role: userRole },
    });

    res.status(201).json(result.rows[0]);
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

export default router;
