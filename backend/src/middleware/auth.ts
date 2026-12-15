import { Request, Response, NextFunction } from 'express';
import jwt from 'jsonwebtoken';
import pool from '../db/connection';
import config from '../config';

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

export function authenticate(req: AuthRequest, res: Response, next: NextFunction) {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return res.status(401).json({ error: 'Authentication required' });
  }

  const token = authHeader.substring(7);
  try {
    const decoded = jwt.verify(token, config.jwtSecret) as any;
    req.user = {
      id: decoded.id,
      tenantId: decoded.tenantId,
      email: decoded.email,
      role: decoded.role,
      firstName: decoded.firstName,
      lastName: decoded.lastName,
    };
    next();
  } catch (err) {
    return res.status(401).json({ error: 'Invalid or expired token' });
  }
}

export function requireRole(...roles: string[]) {
  return (req: AuthRequest, res: Response, next: NextFunction) => {
    if (!req.user) {
      return res.status(401).json({ error: 'Authentication required' });
    }
    if (!roles.includes(req.user.role)) {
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
