import { Request, Response, NextFunction } from 'express';
import jwt from 'jsonwebtoken';
import pool from '../db/connection';
import config from '../config';
import { subscriptionBlockReason } from '../services/subscription';

export interface AuthRequest extends Request {
  user?: {
    id: string;
    tenantId: string | null;
    email: string;
    role: string;
    firstName: string;
    lastName: string;
  };
}

// Verify the token, then load the current user from the database so role,
// tenant and active-status changes take effect immediately instead of trusting
// stale values embedded in an old token.
export async function authenticate(req: AuthRequest, res: Response, next: NextFunction) {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return res.status(401).json({ error: 'Authentication required' });
  }

  const token = authHeader.substring(7);
  try {
    const decoded = jwt.verify(token, config.jwtSecret) as any;
    if (!decoded?.id) {
      return res.status(401).json({ error: 'Invalid or expired token' });
    }

    const result = await pool.query(
      'SELECT id, tenant_id, email, first_name, last_name, role, is_active FROM users WHERE id = $1',
      [decoded.id]
    );
    const user = result.rows[0];
    if (!user) {
      return res.status(401).json({ error: 'Invalid or expired token' });
    }
    if (!user.is_active) {
      return res.status(403).json({ error: 'Account disabled' });
    }

    req.user = {
      id: user.id,
      tenantId: user.tenant_id,
      email: user.email,
      role: user.role,
      firstName: user.first_name,
      lastName: user.last_name,
    };
    next();
  } catch (err: any) {
    if (err?.name === 'TokenExpiredError' || err?.name === 'JsonWebTokenError') {
      return res.status(401).json({ error: 'Invalid or expired token' });
    }
    console.error('Authentication error:', err);
    return res.status(500).json({ error: 'Authentication failed' });
  }
}

export function requireRole(...roles: string[]) {
  return (req: AuthRequest, res: Response, next: NextFunction) => {
    if (!req.user) {
      return res.status(401).json({ error: 'Authentication required' });
    }
    // super_admin always has full access unless a route explicitly says otherwise.
    if (req.user.role !== 'super_admin' && !roles.includes(req.user.role)) {
      return res.status(403).json({ error: 'Insufficient permissions' });
    }
    next();
  };
}

// Super admin can access all tenants; others are scoped
export function tenantScope(req: AuthRequest, res: Response, next: NextFunction) {
  if (!req.user) {
    return res.status(401).json({ error: 'Authentication required' });
  }
  // tenantId is set from user; super_admin can override via query/header
  if (req.user.role === 'super_admin' && req.query.tenant_id) {
    (req as any).tenantId = req.query.tenant_id;
  } else {
    (req as any).tenantId = req.user.tenantId;
  }
  if (!(req as any).tenantId && req.user.role !== 'super_admin') {
    return res.status(403).json({ error: 'No tenant context' });
  }
  next();
}

export function requireTenant(req: AuthRequest, res: Response, next: NextFunction) {
  const tenantId = (req as any).tenantId;
  if (!tenantId) {
    return res.status(400).json({ error: 'Tenant context required' });
  }
  next();
}

// Blocks plan-gated writes (creating leads, agents, invites, knowledge) when a
// trial has ended or a subscription lapsed. Legacy tenants with no plan
// status ('none') are never blocked.
export async function requireActiveSubscription(req: AuthRequest, res: Response, next: NextFunction) {
  try {
    const tenantId = (req as any).tenantId;
    if (!tenantId) return next();
    const result = await pool.query(
      'SELECT plan, plan_status, trial_ends_at, current_period_end FROM tenants WHERE id = $1',
      [tenantId]
    );
    const reason = subscriptionBlockReason(result.rows[0]);
    if (reason) {
      return res.status(403).json({ error: reason, code: 'subscription_required' });
    }
    next();
  } catch (err) {
    console.error('Subscription check failed:', err);
    next();
  }
}
