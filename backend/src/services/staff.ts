import pool from '../db/connection';
import { hashPassword } from '../utils/crypto';
import auditLog from '../utils/audit';

export const STAFF_ROLES = ['admin', 'sales_manager', 'sales_rep', 'viewer'] as const;
export type StaffRole = (typeof STAFF_ROLES)[number];

export const ROLE_LABELS: Record<string, string> = {
  super_admin: 'Super Admin',
  admin: 'Admin',
  sales_manager: 'Sales Manager',
  sales_rep: 'Sales Rep',
  viewer: 'Viewer',
};

// Roles that an actor is allowed to grant/manage. Nobody can create another
// super_admin or promote someone to super_admin through the staff endpoints.
export function assignableRoles(actorRole: string): StaffRole[] {
  if (actorRole === 'super_admin' || actorRole === 'admin') {
    return ['admin', 'sales_manager', 'sales_rep', 'viewer'];
  }
  if (actorRole === 'sales_manager') return ['sales_rep', 'viewer'];
  return [];
}

export function canManageRole(actorRole: string, targetRole: string): boolean {
  if (targetRole === 'super_admin') return false;
  if (actorRole === 'super_admin' || actorRole === 'admin') return true;
  if (actorRole === 'sales_manager') return targetRole === 'sales_rep' || targetRole === 'viewer';
  return false;
}

export interface InviteStaffInput {
  email: string;
  password: string;
  firstName: string;
  lastName: string;
  role?: string;
  phone?: string | null;
}

export async function inviteStaff(
  actor: { id: string; role: string; tenantId: string | null },
  tenantId: string | null,
  input: InviteStaffInput
) {
  const effectiveTenantId = tenantId || actor.tenantId;
  if (!effectiveTenantId) {
    const err: any = new Error('Tenant context required');
    err.status = 400;
    throw err;
  }

  const role = (input.role || 'sales_rep') as StaffRole;
  const allowed = assignableRoles(actor.role);
  if (!allowed.includes(role)) {
    const err: any = new Error('You cannot assign that role.');
    err.status = 403;
    throw err;
  }

  const email = input.email.trim().toLowerCase();
  const existing = await pool.query('SELECT id FROM users WHERE LOWER(email) = $1', [email]);
  if (existing.rows.length > 0) {
    const err: any = new Error('Email already registered');
    err.status = 409;
    throw err;
  }

  const passwordHash = hashPassword(input.password);
  const result = await pool.query(
    `INSERT INTO users (tenant_id, email, password_hash, first_name, last_name, phone, role)
     VALUES ($1, $2, $3, $4, $5, $6, $7)
     RETURNING id, email, first_name, last_name, phone, role, is_active, tenant_id, created_at`,
    [effectiveTenantId, email, passwordHash, input.firstName.trim(), input.lastName.trim(), input.phone || null, role]
  );

  await auditLog({
    tenantId: effectiveTenantId,
    userId: actor.id,
    action: 'user.invited',
    entityType: 'user',
    entityId: result.rows[0].id,
    details: { email, role },
  });

  return result.rows[0];
}
