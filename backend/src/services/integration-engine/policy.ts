import type { ActionLimits } from './types';

// Pure policy decisions for the execution engine: permissions, rate limits,
// circuit breaker and retry classification. DB reads happen in the executor.

export interface PermissionLike {
  enabled: boolean;
  require_approval: boolean;
  limits?: Record<string, any> | null;
}

export interface PolicyDecision {
  allowed: boolean;
  reason?: string;
  code?: 'no_permission' | 'disabled' | 'rate_limited' | 'circuit_open';
  approvalRequired?: boolean;
  retryAfterSeconds?: number;
}

// Level 2 (agent action grant) + Level 3 (approval) decision.
// Absent permission row = denied. Sensitive actions always need approval when
// invoked by an agent; non-sensitive actions need approval only when the
// permission row asks for it.
export function evaluatePermission(
  permission: PermissionLike | null | undefined,
  action: { sensitive?: boolean }
): PolicyDecision {
  if (!permission) return { allowed: false, reason: 'This action is not permitted for this agent.', code: 'no_permission' };
  if (!permission.enabled) return { allowed: false, reason: 'This action is disabled for this agent.', code: 'no_permission' };
  const approvalRequired = Boolean(action.sensitive) || Boolean(permission.require_approval);
  return { allowed: true, approvalRequired };
}

export function effectiveLimits(
  defLimits: ActionLimits | undefined,
  actionLimits: ActionLimits | undefined,
  permissionLimits: Record<string, any> | null | undefined
): ActionLimits {
  const p = permissionLimits || {};
  const pickLimit = (key: keyof ActionLimits): number | undefined => {
    const raw = p[key] ?? actionLimits?.[key] ?? defLimits?.[key];
    const n = Number(raw);
    return Number.isFinite(n) && n > 0 ? Math.floor(n) : undefined;
  };
  return {
    maxPerMinute: pickLimit('maxPerMinute'),
    maxPerHour: pickLimit('maxPerHour'),
    maxPerDay: pickLimit('maxPerDay'),
    timeoutMs: pickLimit('timeoutMs'),
    retries: (() => {
      const raw = p.retries ?? actionLimits?.retries ?? defLimits?.retries;
      const n = Number(raw);
      return Number.isFinite(n) && n >= 0 ? Math.min(Math.floor(n), 5) : undefined;
    })(),
  };
}

export interface UsageCounts {
  lastMinute: number;
  lastHour: number;
  lastDay: number;
}

export function checkRateLimit(
  limits: ActionLimits,
  counts: UsageCounts
): { allowed: boolean; retryAfterSeconds?: number } {
  if (limits.maxPerMinute && counts.lastMinute >= limits.maxPerMinute) return { allowed: false, retryAfterSeconds: 60 };
  if (limits.maxPerHour && counts.lastHour >= limits.maxPerHour) return { allowed: false, retryAfterSeconds: 3600 };
  if (limits.maxPerDay && counts.lastDay >= limits.maxPerDay) return { allowed: false, retryAfterSeconds: 86400 };
  return { allowed: true };
}

export interface FailureStats {
  recentFailures: number;
  lastFailureAt: string | null;
  lastSuccessAt: string | null;
}

// Failure-based circuit breaker: opens after `threshold` failures inside the
// window, stays open for `cooldownMs` after the last failure, closes as soon
// as a success is recorded after that failure.
export function isCircuitOpen(
  stats: FailureStats,
  opts: { threshold?: number; cooldownMs?: number } = {},
  now: number = Date.now()
): boolean {
  const threshold = opts.threshold ?? 5;
  const cooldownMs = opts.cooldownMs ?? 60_000;
  if (stats.recentFailures < threshold || !stats.lastFailureAt) return false;
  const lastFail = new Date(stats.lastFailureAt).getTime();
  if (!Number.isFinite(lastFail) || now - lastFail > cooldownMs) return false;
  if (stats.lastSuccessAt) {
    const lastOk = new Date(stats.lastSuccessAt).getTime();
    if (Number.isFinite(lastOk) && lastOk > lastFail) return false;
  }
  return true;
}

// Retry only on retryable errors (network/timeout/429/5xx). Non-idempotent
// actions default to 0 retries unless the definition explicitly allows them.
export function shouldRetry(error: { retryable?: boolean } | null | undefined, attempt: number, maxRetries: number): boolean {
  if (attempt > maxRetries) return false;
  return Boolean(error?.retryable);
}
