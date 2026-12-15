import { Router } from 'express';
import { z } from 'zod';
import crypto from 'crypto';
import axios from 'axios';
import { AuthRequest, authenticate } from '../middleware/auth';
import pool from '../db/connection';
import { hashPassword, verifyPassword } from '../utils/crypto';
import jwt from 'jsonwebtoken';
import config from '../config';
import auditLog from '../utils/audit';
import { parseBody } from '../utils/validation';
import { inviteStaff } from '../services/staff';
import { getEmailService, getPlatformEmailService } from '../services/email';
import { trialEndsAt } from '../services/subscription';
import { verifyFirebaseIdToken } from '../services/firebase-auth';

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

// Public setup status. Registration is open for self-serve workspaces;
// needsSetup is true only before the platform owner account exists.
router.get('/setup-status', async (_req, res) => {
  try {
    const result = await pool.query('SELECT COUNT(*)::int AS count FROM users');
    res.json({
      needsSetup: (result.rows[0]?.count || 0) === 0,
      registrationOpen: true,
      googleAuth: Boolean(config.googleClientId && config.googleClientSecret),
    });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

router.get('/oauth-status', async (_req, res) => {
  res.json({ google: Boolean(config.googleClientId && config.googleClientSecret) });
});

// Register: the first account becomes the platform owner (super_admin).
// Later sign-ups create their own workspace as admin on a 14-day free trial.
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
    const isFirstUser = (userCount.rows[0]?.count || 0) === 0;
    const role = isFirstUser ? 'super_admin' : 'admin';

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
      'INSERT INTO tenants (name, slug, plan, plan_status, trial_ends_at) VALUES ($1, $2, $3, $4, $5) RETURNING id',
      [businessName, slug, isFirstUser ? 'free' : 'trial', isFirstUser ? 'none' : 'trial', isFirstUser ? null : trialEndsAt(14)]
    );
    const tenantId = tenantRes.rows[0].id;

    await client.query('INSERT INTO tenant_settings (tenant_id) VALUES ($1)', [tenantId]);

    const passwordHash = hashPassword(password);
    const userRes = await client.query(
      `INSERT INTO users (tenant_id, email, password_hash, first_name, last_name, role, email_verified_at)
       VALUES ($1, $2, $3, $4, $5, $6, NULL)
       RETURNING id, email, first_name, last_name, role, tenant_id`,
      [tenantId, email, passwordHash, firstName, lastName, role]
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
      details: { email, role: user.role, isFirst: isFirstUser },
    });

    // Best-effort verification email (non-blocking when mail is not configured).
    await issueEmailVerification(user).catch((err) => console.error('Verification email failed:', err?.message || err));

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
      `SELECT id, tenant_id, email, password_hash, first_name, last_name, role, is_active, email_verified_at FROM users WHERE LOWER(email) = $1`,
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
        emailVerifiedAt: user.email_verified_at || null,
      },
    });
  } catch (err: any) {
    console.error('Login error:', err);
    res.status(500).json({ error: err.message || 'Login failed' });
  }
});

// ---------------------------------------------------------------------------
// Password recovery
// ---------------------------------------------------------------------------
const forgotSchema = z.object({ email: z.string().trim().email().max(255) });
const resetSchema = z.object({
  token: z.string().trim().min(10).max(200),
  password: z.string().min(8, 'Password must be at least 8 characters').max(200),
});

function sha256Hex(value: string): string {
  return crypto.createHash('sha256').update(value).digest('hex');
}

function escapeHtml(value: any): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

router.post('/forgot-password', async (req, res) => {
  const parsed = parseBody(forgotSchema, req.body);
  if (!parsed.ok) return res.status(400).json({ error: parsed.error });
  const email = parsed.data.email.toLowerCase();

  try {
    const result = await pool.query(
      'SELECT id, tenant_id, first_name FROM users WHERE LOWER(email) = $1 AND is_active = TRUE',
      [email]
    );
    const user = result.rows[0];
    if (user) {
      const rawToken = crypto.randomBytes(32).toString('hex');
      await pool.query(
        'UPDATE users SET reset_token_hash = $1, reset_expires_at = NOW() + INTERVAL $2 WHERE id = $3',
        [sha256Hex(rawToken), '1 hour', user.id]
      );
      const frontend = String(config.frontendUrl || '').split(',')[0].trim().replace(/\/$/, '');
      const link = `${frontend}/reset-password?token=${rawToken}`;
      const html = `
        <div style="font-family: Arial, sans-serif; max-width: 560px; margin: 0 auto;">
          <h2 style="color: #16a34a;">Reset your Halo Halo password</h2>
          <p>Hi ${escapeHtml(user.first_name || 'there')},</p>
          <p>We received a request to reset your password. This link is valid for 1 hour:</p>
          <p><a href="${escapeHtml(link)}" style="display:inline-block;background:#16a34a;color:#fff;padding:12px 20px;border-radius:8px;text-decoration:none;">Reset password</a></p>
          <p>If you did not request this, ignore this email — your password will not change.</p>
        </div>`;

      let service: any = null;
      try {
        service = user.tenant_id ? await getEmailService(user.tenant_id) : null;
      } catch {
        service = null;
      }
      if (!service) service = getPlatformEmailService();

      if (service) {
        await service.sendEmail(email, 'Reset your Halo Halo password', html).catch((err: any) => {
          console.error('Password reset email failed:', err?.message || err);
        });
      } else {
        // No mail configured on this server: keep the link in server logs only.
        console.log(`[dev] Password reset link for ${email}: ${link}`);
      }

      await auditLog({
        tenantId: user.tenant_id,
        userId: user.id,
        action: 'user.password_reset_requested',
        entityType: 'user',
        entityId: user.id,
      });
    }
  } catch (err: any) {
    console.error('Forgot password error:', err?.message || err);
  }
  // Always the same answer, so the endpoint cannot be used to probe accounts.
  res.json({ message: 'If an account exists for that email, a password reset link is on its way.' });
});

router.post('/reset-password', async (req, res) => {
  const parsed = parseBody(resetSchema, req.body);
  if (!parsed.ok) return res.status(400).json({ error: parsed.error });
  try {
    const tokenHash = sha256Hex(parsed.data.token);
    const found = await pool.query(
      'SELECT id, tenant_id FROM users WHERE reset_token_hash = $1 AND reset_expires_at > NOW() AND is_active = TRUE',
      [tokenHash]
    );
    if (found.rows.length === 0) {
      return res.status(400).json({ error: 'This reset link is invalid or has expired. Request a new one.' });
    }
    const user = found.rows[0];
    await pool.query(
      'UPDATE users SET password_hash = $1, reset_token_hash = NULL, reset_expires_at = NULL, updated_at = NOW() WHERE id = $2',
      [hashPassword(parsed.data.password), user.id]
    );
    await auditLog({
      tenantId: user.tenant_id,
      userId: user.id,
      action: 'user.password_reset_completed',
      entityType: 'user',
      entityId: user.id,
    });
    res.json({ message: 'Password updated. You can now sign in.' });
  } catch (err: any) {
    console.error('Reset password error:', err?.message || err);
    res.status(500).json({ error: err.message || 'Could not reset your password.' });
  }
});

// ---------------------------------------------------------------------------
// Email verification (soft: users can sign in, with an in-app reminder banner
// until verified; Google and invitation-accepted accounts are auto-verified)
// ---------------------------------------------------------------------------
async function issueEmailVerification(user: { id: string; email: string; first_name?: string; tenant_id?: string | null }) {
  const rawToken = crypto.randomBytes(32).toString('hex');
  await pool.query('DELETE FROM email_verifications WHERE user_id = $1', [user.id]);
  await pool.query(
    "INSERT INTO email_verifications (user_id, token_hash, expires_at) VALUES ($1, $2, NOW() + INTERVAL '24 hours')",
    [user.id, sha256Hex(rawToken)]
  );
  const frontend = String(config.frontendUrl || '').split(',')[0].trim().replace(/\/$/, '');
  const link = `${frontend}/api/auth/verify-email?token=${rawToken}`;
  const html = `
    <div style="font-family: Arial, sans-serif; max-width: 560px; margin: 0 auto;">
      <h2 style="color: #be6a7a;">Verify your Halo Halo email</h2>
      <p>Hi ${escapeHtml(user.first_name || 'there')},</p>
      <p>Welcome to Halo Halo. Please confirm this email address to secure your account:</p>
      <p><a href="${escapeHtml(link)}" style="display:inline-block;background:#be6a7a;color:#fff;padding:12px 20px;border-radius:8px;text-decoration:none;">Verify my email</a></p>
      <p>This link is valid for 24 hours. If you did not create a Halo Halo account, ignore this email.</p>
    </div>`;

  let service: any = null;
  try {
    service = user.tenant_id ? await getEmailService(user.tenant_id) : null;
  } catch {
    service = null;
  }
  if (!service) service = getPlatformEmailService();
  if (service) {
    await service.sendEmail(user.email, 'Verify your Halo Halo email', html).catch((err: any) => {
      console.error('Verification email failed:', err?.message || err);
    });
  } else {
    console.log(`[dev] Email verification link for ${user.email}: ${link}`);
  }
}

router.post('/resend-verification', authenticate, async (req: AuthRequest, res) => {
  try {
    const result = await pool.query('SELECT id, email, first_name, tenant_id, email_verified_at FROM users WHERE id = $1', [
      req.user!.id,
    ]);
    const user = result.rows[0];
    if (!user) return res.status(404).json({ error: 'User not found' });
    if (user.email_verified_at) return res.json({ verified: true, message: 'Your email is already verified.' });
    await issueEmailVerification(user);
    res.json({ verified: false, message: 'Verification email sent. Check your inbox (and spam folder).' });
  } catch (err: any) {
    res.status(500).json({ error: err.message || 'Could not send the verification email.' });
  }
});

router.get('/verify-email', async (req, res) => {
  const frontend = String(config.frontendUrl || '').split(',')[0].trim().replace(/\/$/, '') || '/';
  const page = (ok: boolean, message: string) =>
    res
      .status(ok ? 200 : 400)
      .type('html')
      .send(
        `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Halo Halo</title>
        <style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#fdf3f5;color:#431407;font-family:system-ui,sans-serif}main{background:#fff;border:1px solid #f5d7dc;border-radius:16px;padding:28px;width:min(420px,calc(100vw - 32px));text-align:center}h1{font-size:20px}p{color:#57534e;line-height:1.5}a{color:#be123c;font-weight:600}</style></head>
        <body><main><h1>${ok ? 'Email verified' : 'Link problem'}</h1><p>${escapeHtml(message)}</p><a href="${escapeHtml(frontend)}/login">Go to sign in</a></main>
        ${ok ? `<script>setTimeout(function(){window.location.href=${JSON.stringify(`${frontend}/login?verified=1`)}},900)</script>` : ''}
        </body></html>`
      );

  try {
    const token = typeof req.query.token === 'string' ? req.query.token.trim() : '';
    if (!token) return page(false, 'Missing verification token.');
    const found = await pool.query(
      'SELECT user_id FROM email_verifications WHERE token_hash = $1 AND expires_at > NOW()',
      [sha256Hex(token)]
    );
    if (found.rows.length === 0) {
      return page(false, 'This verification link is invalid or has expired. Sign in and request a new one.');
    }
    const userId = found.rows[0].user_id;
    await pool.query('UPDATE users SET email_verified_at = NOW() WHERE id = $1', [userId]);
    await pool.query('DELETE FROM email_verifications WHERE user_id = $1', [userId]);
    return page(true, 'Your email is verified. You can now sign in to Halo Halo.');
  } catch (err: any) {
    console.error('Verify email error:', err?.message || err);
    return page(false, 'Something went wrong verifying your email. Please try again.');
  }
});

// ---------------------------------------------------------------------------
// Team invitations: preview + accept (invitee sets their own password)
// ---------------------------------------------------------------------------
router.get('/invite-info', async (req, res) => {
  try {
    const token = typeof req.query.token === 'string' ? req.query.token.trim() : '';
    if (!token) return res.status(400).json({ error: 'Missing invitation token.' });
    const result = await pool.query(
      `SELECT i.email, i.role, i.expires_at, i.accepted_at, t.name AS tenant_name
       FROM team_invitations i JOIN tenants t ON t.id = i.tenant_id
       WHERE i.token_hash = $1`,
      [sha256Hex(token)]
    );
    const inv = result.rows[0];
    if (!inv || inv.accepted_at || new Date(inv.expires_at).getTime() < Date.now()) {
      return res.status(400).json({ error: 'This invitation link is invalid or has expired. Ask your administrator for a new one.' });
    }
    res.json({ email: inv.email, role: inv.role, tenantName: inv.tenant_name, expiresAt: inv.expires_at });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

const acceptInviteSchema = z.object({
  token: z.string().trim().min(10).max(200),
  firstName: z.string().trim().min(1).max(100),
  lastName: z.string().trim().min(1).max(100),
  password: z.string().min(8, 'Password must be at least 8 characters').max(200),
});

router.post('/accept-invite', async (req, res) => {
  const parsed = parseBody(acceptInviteSchema, req.body);
  if (!parsed.ok) return res.status(400).json({ error: parsed.error });
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const found = await client.query(
      'SELECT * FROM team_invitations WHERE token_hash = $1 FOR UPDATE',
      [sha256Hex(parsed.data.token)]
    );
    const inv = found.rows[0];
    if (!inv || inv.accepted_at || new Date(inv.expires_at).getTime() < Date.now()) {
      await client.query('ROLLBACK');
      return res.status(400).json({ error: 'This invitation link is invalid or has expired. Ask your administrator for a new one.' });
    }

    const existing = await client.query('SELECT id FROM users WHERE LOWER(email) = $1', [String(inv.email).toLowerCase()]);
    if (existing.rows.length > 0) {
      await client.query('ROLLBACK');
      return res.status(409).json({ error: 'An account with this email already exists. Sign in instead, or ask your administrator to invite a different email.' });
    }

    const userRes = await client.query(
      `INSERT INTO users (tenant_id, email, password_hash, first_name, last_name, role, auth_provider, email_verified_at)
       VALUES ($1, $2, $3, $4, $5, $6, 'invite', NOW())
       RETURNING id, tenant_id, email, first_name, last_name, role`,
      [inv.tenant_id, inv.email, hashPassword(parsed.data.password), parsed.data.firstName, parsed.data.lastName, inv.role]
    );
    const user = userRes.rows[0];
    await client.query(
      'UPDATE team_invitations SET accepted_at = NOW(), accepted_by = $1 WHERE id = $2',
      [user.id, inv.id]
    );
    await client.query('COMMIT');

    await auditLog({
      tenantId: user.tenant_id,
      userId: user.id,
      action: 'user.invitation_accepted',
      entityType: 'user',
      entityId: user.id,
      details: { email: user.email, role: user.role },
    });

    res.status(201).json({
      token: signToken(user),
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
      return res.status(409).json({ error: 'An account with this email already exists. Sign in instead.' });
    }
    console.error('Accept invite error:', err?.message || err);
    res.status(500).json({ error: err.message || 'Could not accept the invitation.' });
  } finally {
    client.release();
  }
});

// ---------------------------------------------------------------------------
// Firebase Google sign-in: the frontend signs in with Firebase Auth (popup),
// this endpoint verifies the Firebase ID token and issues a Halo Halo session.
// ---------------------------------------------------------------------------
const firebaseLoginSchema = z.object({
  idToken: z.string().min(50).max(10000),
  mode: z.enum(['login', 'register']).optional(),
});

router.post('/firebase', async (req, res) => {
  const parsed = parseBody(firebaseLoginSchema, req.body);
  if (!parsed.ok) return res.status(400).json({ error: parsed.error });
  const mode = parsed.data.mode || 'login';

  try {
    const claims = await verifyFirebaseIdToken(parsed.data.idToken, config.firebaseProjectId);
    const email = claims.email;

    let userRes = await pool.query(
      'SELECT id, tenant_id, email, first_name, last_name, role, is_active, email_verified_at FROM users WHERE LOWER(email) = $1',
      [email]
    );
    let user = userRes.rows[0];

    if (user && !user.is_active) {
      return res.status(403).json({ error: 'This account is disabled. Contact your administrator.' });
    }

    if (!user) {
      if (mode !== 'register') {
        return res.status(404).json({
          error: 'No Halo Halo account exists for this email yet. Create an account first, then sign in with Google.',
        });
      }
      const businessName = `${claims.firstName}${claims.lastName ? ` ${claims.lastName}` : ''}’s Business`.slice(0, 255);
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        await client.query('LOCK TABLE users IN EXCLUSIVE MODE');
        const countRes = await client.query('SELECT COUNT(*)::int AS count FROM users');
        const isFirstUser = (countRes.rows[0]?.count || 0) === 0;
        const baseSlug =
          businessName.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 80) || 'business';
        let slug = baseSlug;
        for (let attempt = 0; attempt < 20; attempt += 1) {
          const clash = await client.query('SELECT 1 FROM tenants WHERE slug = $1', [slug]);
          if (clash.rows.length === 0) break;
          slug = `${baseSlug}-${attempt + 2}`;
        }
        const tenantRes = await client.query(
          'INSERT INTO tenants (name, slug, plan, plan_status, trial_ends_at) VALUES ($1, $2, $3, $4, $5) RETURNING id',
          [businessName, slug, isFirstUser ? 'free' : 'trial', isFirstUser ? 'none' : 'trial', isFirstUser ? null : trialEndsAt(14)]
        );
        const tenantId = tenantRes.rows[0].id;
        await client.query('INSERT INTO tenant_settings (tenant_id) VALUES ($1)', [tenantId]);
        const created = await client.query(
          `INSERT INTO users (tenant_id, email, password_hash, first_name, last_name, role, auth_provider, email_verified_at)
           VALUES ($1, $2, $3, $4, $5, $6, 'google', NOW())
           RETURNING id, tenant_id, email, first_name, last_name, role, email_verified_at`,
          [
            tenantId,
            email,
            hashPassword(crypto.randomBytes(32).toString('hex')),
            claims.firstName,
            claims.lastName,
            isFirstUser ? 'super_admin' : 'admin',
          ]
        );
        user = created.rows[0];
        await client.query('COMMIT');
        await auditLog({
          tenantId: user.tenant_id,
          userId: user.id,
          action: 'user.registered_firebase',
          entityType: 'user',
          entityId: user.id,
        });
      } catch (err) {
        await client.query('ROLLBACK').catch(() => {});
        throw err;
      } finally {
        client.release();
      }
    } else {
      // Google proves ownership of the email: mark verified if it was not.
      await pool.query('UPDATE users SET email_verified_at = COALESCE(email_verified_at, NOW()) WHERE id = $1', [user.id]);
      user = { ...user, email_verified_at: user.email_verified_at || new Date().toISOString() };
    }

    await pool.query('UPDATE users SET last_login_at = NOW() WHERE id = $1', [user.id]);
    const token = signToken(user);
    await auditLog({ tenantId: user.tenant_id, userId: user.id, action: 'user.login_firebase', entityType: 'user', entityId: user.id });

    return res.json({
      token,
      user: {
        id: user.id,
        email: user.email,
        firstName: user.first_name,
        lastName: user.last_name,
        role: user.role,
        tenantId: user.tenant_id,
        emailVerifiedAt: user.email_verified_at || new Date().toISOString(),
      },
    });
  } catch (err: any) {
    if (err?.code === '23505') {
      return res.status(409).json({ error: 'An account with this email already exists. Sign in with your password instead.' });
    }
    console.error('Firebase sign-in error:', err?.message || err);
    return res.status(401).json({ error: String(err?.message || 'Google sign-in failed. Please try again.').slice(0, 300) });
  }
});

// ---------------------------------------------------------------------------
// Google sign-in / sign-up (OAuth authorization code flow via popup)
// Uses the same GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET as email sign-in,
// with redirect URI: <BASE_URL>/api/auth/google/callback
// ---------------------------------------------------------------------------
function googleConfigured(): boolean {
  return Boolean(config.googleClientId && config.googleClientSecret);
}

function publicBaseUrl(req: any): string {
  const configured = (config.baseUrl || '').replace(/\/$/, '');
  if (configured) return configured;
  return `${req.protocol}://${req.get('host')}`.replace(/\/$/, '');
}

function googleRedirectUri(req: any): string {
  return `${publicBaseUrl(req)}/api/auth/google/callback`;
}

function googleResultHtml(ok: boolean, message: string, token?: string): string {
  const frontend = String(config.frontendUrl || '').split(',')[0].trim().replace(/\/$/, '') || '/';
  const payload = JSON.stringify({
    type: 'halo-google-auth',
    ok,
    token: ok ? token || null : null,
    error: ok ? null : message,
  }).replace(/</g, '\\u003c');
  const title = ok ? 'Signed in' : 'Sign-in problem';
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>${escapeHtml(title)}</title>
<style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#f8fafc;color:#0f172a;font-family:system-ui,sans-serif}main{width:min(400px,calc(100vw - 32px));background:#fff;border:1px solid #e2e8f0;border-radius:16px;padding:28px;text-align:center}h1{font-size:19px;margin:0 0 8px}p{color:#475569;font-size:14px;line-height:1.5;word-break:break-word}a{color:#15803d;font-size:14px}</style></head>
<body><main><h1>${escapeHtml(title)}</h1><p>${escapeHtml(message)}</p><a href="${escapeHtml(frontend)}/login">Back to sign in</a></main>
<script>
(function(){
  var payload = ${payload};
  try { if (payload.ok && payload.token) localStorage.setItem('token', payload.token); } catch (e) {}
  try { if (window.opener && !window.opener.closed) { window.opener.postMessage(payload, '*'); window.close(); return; } } catch (e) {}
  ${ok ? `setTimeout(function(){ window.location.href = ${JSON.stringify(`${frontend}/`)}; }, 700);` : ''}
})();
</script></body></html>`;
}

function decodeGoogleIdToken(idToken: string): any {
  const parts = idToken.split('.');
  if (parts.length < 2) throw new Error('Invalid Google sign-in response.');
  const payload = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'));
  if (payload.aud !== config.googleClientId) throw new Error('Google sign-in app mismatch.');
  if (payload.iss !== 'https://accounts.google.com' && payload.iss !== 'accounts.google.com') {
    throw new Error('Google sign-in issuer mismatch.');
  }
  if (payload.email_verified !== undefined && payload.email_verified !== true && payload.email_verified !== 'true') {
    throw new Error('Your Google email is not verified.');
  }
  return payload;
}

router.get('/google/start', (req, res) => {
  if (!googleConfigured()) {
    return res.status(400).json({ error: 'Google sign-in is not configured on this server.' });
  }
  const mode = String(req.query.mode || 'login') === 'register' ? 'register' : 'login';
  const state = jwt.sign(
    { typ: 'google_auth', mode, nonce: crypto.randomBytes(12).toString('hex') },
    config.jwtSecret,
    { expiresIn: '10m' }
  );
  const url = new URL('https://accounts.google.com/o/oauth2/v2/auth');
  url.searchParams.set('client_id', config.googleClientId);
  url.searchParams.set('redirect_uri', googleRedirectUri(req));
  url.searchParams.set('response_type', 'code');
  url.searchParams.set('scope', 'openid email profile');
  url.searchParams.set('state', state);
  url.searchParams.set('prompt', 'select_account');
  url.searchParams.set('access_type', 'offline');
  res.redirect(url.toString());
});

router.get('/google/callback', async (req, res) => {
  try {
    if (req.query.error) {
      return res.status(200).type('html').send(googleResultHtml(false, String(req.query.error_description || req.query.error || 'Google sign-in was cancelled.')));
    }
    if (!googleConfigured()) {
      return res.status(200).type('html').send(googleResultHtml(false, 'Google sign-in is not configured on this server.'));
    }
    const stateToken = typeof req.query.state === 'string' ? req.query.state : '';
    if (!stateToken) throw new Error('Missing sign-in state.');
    const decoded = jwt.verify(stateToken, config.jwtSecret) as any;
    if (decoded?.typ !== 'google_auth') throw new Error('Invalid sign-in state.');
    const mode = decoded.mode === 'register' ? 'register' : 'login';

    const code = typeof req.query.code === 'string' ? req.query.code : '';
    if (!code) throw new Error('Google sign-in was cancelled.');

    const tokenRes = await axios.post(
      'https://oauth2.googleapis.com/token',
      new URLSearchParams({
        code,
        client_id: config.googleClientId,
        client_secret: config.googleClientSecret,
        redirect_uri: googleRedirectUri(req),
        grant_type: 'authorization_code',
      }).toString(),
      { headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, timeout: 20000 }
    );
    const idToken = String(tokenRes.data?.id_token || '');
    if (!idToken) throw new Error('Google did not return an identity token.');
    const claims = decodeGoogleIdToken(idToken);
    const email = String(claims.email || '').trim().toLowerCase();
    if (!email || !email.includes('@')) throw new Error('Could not read your email from Google.');

    let userRes = await pool.query(
      'SELECT id, tenant_id, email, first_name, last_name, role, is_active FROM users WHERE LOWER(email) = $1',
      [email]
    );
    let user = userRes.rows[0];

    if (user && !user.is_active) {
      return res.status(200).type('html').send(googleResultHtml(false, 'This account is disabled. Contact your administrator.'));
    }

    if (!user) {
      if (mode !== 'register') {
        return res.status(200).type('html').send(googleResultHtml(false, 'No Halo Halo account exists for this email yet. Create an account first, then sign in.'));
      }
      const firstName = String(claims.given_name || String(claims.name || '').split(' ')[0] || 'User').trim().slice(0, 100) || 'User';
      const lastName = String(claims.family_name || String(claims.name || '').split(' ').slice(1).join(' ') || '').trim().slice(0, 100);
      const businessName = `${firstName}${lastName ? ` ${lastName}` : ''}’s Business`.slice(0, 255);

      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        await client.query('LOCK TABLE users IN EXCLUSIVE MODE');
        const countRes = await client.query('SELECT COUNT(*)::int AS count FROM users');
        const isFirstUser = (countRes.rows[0]?.count || 0) === 0;
        const baseSlug = businessName.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 80) || 'business';
        let slug = baseSlug;
        for (let attempt = 0; attempt < 20; attempt += 1) {
          const clash = await client.query('SELECT 1 FROM tenants WHERE slug = $1', [slug]);
          if (clash.rows.length === 0) break;
          slug = `${baseSlug}-${attempt + 2}`;
        }
        const tenantRes = await client.query(
          'INSERT INTO tenants (name, slug, plan, plan_status, trial_ends_at) VALUES ($1, $2, $3, $4, $5) RETURNING id',
          [businessName, slug, isFirstUser ? 'free' : 'trial', isFirstUser ? 'none' : 'trial', isFirstUser ? null : trialEndsAt(14)]
        );
        const tenantId = tenantRes.rows[0].id;
        await client.query('INSERT INTO tenant_settings (tenant_id) VALUES ($1)', [tenantId]);
        const created = await client.query(
          `INSERT INTO users (tenant_id, email, password_hash, first_name, last_name, role, auth_provider, email_verified_at)
           VALUES ($1, $2, $3, $4, $5, $6, 'google', NOW())
           RETURNING id, tenant_id, email, first_name, last_name, role, is_active`,
          [tenantId, email, hashPassword(crypto.randomBytes(32).toString('hex')), firstName, lastName, isFirstUser ? 'super_admin' : 'admin']
        );
        user = created.rows[0];
        await client.query('COMMIT');
        await auditLog({ tenantId: user.tenant_id, userId: user.id, action: 'user.registered_google', entityType: 'user', entityId: user.id });
      } catch (err) {
        await client.query('ROLLBACK').catch(() => {});
        throw err;
      } finally {
        client.release();
      }
    }

    await pool.query('UPDATE users SET last_login_at = NOW() WHERE id = $1', [user.id]);
    const token = signToken(user);
    await auditLog({ tenantId: user.tenant_id, userId: user.id, action: 'user.login_google', entityType: 'user', entityId: user.id });
    return res.status(200).type('html').send(googleResultHtml(true, 'Signed in with Google.', token));
  } catch (err: any) {
    console.error('Google callback error:', err?.response?.data || err?.message || err);
    const message =
      err?.name === 'TokenExpiredError'
        ? 'The sign-in link expired. Close this window and try again.'
        : String(err?.response?.data?.error_description || err?.message || 'Google sign-in failed.');
    return res.status(200).type('html').send(googleResultHtml(false, message.slice(0, 400)));
  }
});

// Get current user
router.get('/me', authenticate, async (req: AuthRequest, res) => {
  try {
    const result = await pool.query(
      `SELECT u.id, u.tenant_id, u.email, u.first_name, u.last_name, u.role, u.phone, u.is_active, u.last_login_at, u.email_verified_at,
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
