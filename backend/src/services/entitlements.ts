import { Response, NextFunction } from 'express';
import pool from '../db/connection';
import type { AuthRequest } from '../middleware/auth';

// Stage 10: plan entitlements. Limits live in `plan_entitlements` (seeded by
// platform.sql); usage is counted live from the tenant's own tables.
// Fails open only when the tables are missing (pre-migration) so the existing
// product keeps working while the migration rolls out.

export type EntitlementKey = 'leads' | 'ai_calls' | 'workflows' | 'marketplace' | 'storage';

export interface PlanEntitlementRow {
  plan: string;
  leads_limit: number | null;
  ai_calls_monthly: number | null;
  workflows_limit: number | null;
  marketplace_limit: number | null;
  storage_mb: number | null;
}

export interface EntitlementUsage {
  leads: number;
  ai_calls: number;
  workflows: number;
  marketplace: number;
  storage_mb: number;
}

export interface EntitlementStatus {
  plan: string;
  plan_status: string | null;
  limits: PlanEntitlementRow;
  usage: EntitlementUsage;
  checks: Record<EntitlementKey, { used: number; limit: number | null; allowed: boolean; pct: number | null }>;
}

const FREE_DEFAULT: PlanEntitlementRow = {
  plan: 'free',
  leads_limit: 100,
  ai_calls_monthly: 1000,
  workflows_limit: 1,
  marketplace_limit: 1,
  storage_mb: 100,
};

export function normalizePlanId(plan: string | null | undefined): string {
  const p = String(plan || '').trim().toLowerCase();
  if (!p || p === 'trial' || p === 'free') return 'free';
  if (['starter', 'growth', 'pro'].includes(p)) return p;
  return 'free';
}

function limitFor(row: PlanEntitlementRow, key: EntitlementKey): number | null {
  switch (key) {
    case 'leads':
      return row.leads_limit;
    case 'ai_calls':
      return row.ai_calls_monthly;
    case 'workflows':
      return row.workflows_limit;
    case 'marketplace':
      return row.marketplace_limit;
    case 'storage':
      return row.storage_mb;
    default:
      return null;
  }
}

export function usageFor(usage: EntitlementUsage, key: EntitlementKey): number {
  switch (key) {
    case 'leads':
      return usage.leads;
    case 'ai_calls':
      return usage.ai_calls;
    case 'workflows':
      return usage.workflows;
    case 'marketplace':
      return usage.marketplace;
    case 'storage':
      return usage.storage_mb;
    default:
      return 0;
  }
}

export async function getEntitlementStatus(tenantId: string): Promise<EntitlementStatus | null> {
  try {
    const tenantRes = await pool.query('SELECT plan, plan_status FROM tenants WHERE id = $1', [tenantId]);
    if (tenantRes.rows.length === 0) return null;
    const planId = normalizePlanId(tenantRes.rows[0].plan);
    const limitsRes = await pool
      .query(
        'SELECT plan, leads_limit, ai_calls_monthly, workflows_limit, marketplace_limit, storage_mb FROM plan_entitlements WHERE plan = $1',
        [planId]
      )
      .catch(() => ({ rows: [] as any[] }));
    const raw = (limitsRes.rows[0] as PlanEntitlementRow | undefined) || { ...FREE_DEFAULT, plan: planId };

    const [leadsRes, aiRes, wfRes, connRes, storageRes] = await Promise.all([
      pool.query('SELECT COUNT(*)::int AS n FROM leads WHERE tenant_id = $1', [tenantId]).catch(() => ({ rows: [{ n: 0 }] })),
      pool
        .query(
          `SELECT COUNT(*)::int AS n FROM ai_usage_events
           WHERE tenant_id = $1 AND status = 'success' AND created_at >= date_trunc('month', NOW())`,
          [tenantId]
        )
        .catch(() => ({ rows: [{ n: 0 }] })),
      pool
        .query('SELECT COUNT(*)::int AS n FROM workflows WHERE tenant_id = $1', [tenantId])
        .catch(() => ({ rows: [{ n: 0 }] })),
      pool
        .query('SELECT COUNT(*)::int AS n FROM integration_connections WHERE tenant_id = $1', [tenantId])
        .catch(() => ({ rows: [{ n: 0 }] })),
      pool
        .query('SELECT COALESCE(SUM(file_size), 0)::bigint AS n FROM file_blobs WHERE tenant_id = $1', [tenantId])
        .catch(() => ({ rows: [{ n: 0 }] })),
    ]);

    const usage: EntitlementUsage = {
      leads: Number(leadsRes.rows[0]?.n || 0),
      ai_calls: Number(aiRes.rows[0]?.n || 0),
      workflows: Number(wfRes.rows[0]?.n || 0),
      marketplace: Number(connRes.rows[0]?.n || 0),
      storage_mb: Math.round((Number(storageRes.rows[0]?.n || 0) / (1024 * 1024)) * 10) / 10,
    };

    const keys: EntitlementKey[] = ['leads', 'ai_calls', 'workflows', 'marketplace', 'storage'];
    const checks = {} as EntitlementStatus['checks'];
    for (const key of keys) {
      const limit = limitFor(raw, key);
      const used = usageFor(usage, key);
      checks[key] = {
        used,
        limit,
        allowed: limit === null || used < limit,
        pct: limit && limit > 0 ? Math.round((used / limit) * 1000) / 10 : null,
      };
    }

    return {
      plan: planId,
      plan_status: tenantRes.rows[0].plan_status || null,
      limits: raw,
      usage,
      checks,
    };
  } catch {
    return null;
  }
}

export function limitMessage(key: EntitlementKey, limit: number | null, plan: string): string {
  const labels: Record<EntitlementKey, string> = {
    leads: 'lead',
    ai_calls: 'monthly AI call',
    workflows: 'automation workflow',
    marketplace: 'marketplace connection',
    storage: 'MB of storage',
  };
  const label = labels[key] || key;
  const cap = limit === null ? '' : ` (${limit} ${key === 'storage' ? 'MB' : key === 'ai_calls' ? 'calls' : 'allowed'})`;
  return `Your ${plan} plan has reached its ${label} limit${cap}. Upgrade in Subscription to add more.`;
}

// Checks whether one more of `key` fits the tenant's plan. Fails open when
// entitlements cannot be read (tables missing / DB hiccup) so the product
// never blocks because of the quota system itself.
export async function checkEntitlement(
  tenantId: string,
  key: EntitlementKey
): Promise<{ allowed: boolean; reason?: string; limit?: number | null; used?: number; plan?: string }> {
  const status = await getEntitlementStatus(tenantId);
  if (!status) return { allowed: true };
  const check = status.checks[key];
  if (check.allowed) return { allowed: true };
  return {
    allowed: false,
    reason: limitMessage(key, check.limit, status.plan),
    limit: check.limit,
    used: check.used,
    plan: status.plan,
  };
}

// Middleware for write routes. Responds 403 { error, code: 'plan_limit' }.
export function requireEntitlement(key: EntitlementKey) {
  return async (req: AuthRequest, res: Response, next: NextFunction) => {
    try {
      const tenantId = (req as any).tenantId;
      if (!tenantId) return next();
      const result = await checkEntitlement(tenantId, key);
      if (!result.allowed) {
        return res.status(403).json({ error: result.reason, code: 'plan_limit', limit: result.limit, used: result.used });
      }
      next();
    } catch {
      next();
    }
  };
}

// Lightweight AI-call quota guard for the hot path (cached briefly).
const aiQuotaCache = new Map<string, { at: number; allowed: boolean }>();
const AI_QUOTA_TTL_MS = 60_000;

export async function checkAiQuota(tenantId: string): Promise<boolean> {
  const hit = aiQuotaCache.get(tenantId);
  if (hit && Date.now() - hit.at < AI_QUOTA_TTL_MS) return hit.allowed;
  const result = await checkEntitlement(tenantId, 'ai_calls');
  aiQuotaCache.set(tenantId, { at: Date.now(), allowed: result.allowed });
  return result.allowed;
}

export function clearEntitlementCache(tenantId?: string): void {
  if (tenantId) aiQuotaCache.delete(tenantId);
  else aiQuotaCache.clear();
}
