import pool from '../db/connection';

// Stage 7: lightweight observability. Structured system events live in
// `system_events` (best effort; telemetry must never break a business flow).
// Writes are fire-and-forget and bounded.

export type EventLevel = 'debug' | 'info' | 'warn' | 'error';

export interface SystemEventInput {
  tenantId?: string | null;
  level?: EventLevel;
  source: string;
  message: string;
  context?: Record<string, any>;
  createdAt?: Date;
}

function clean(source: string): string {
  return String(source || 'app').replace(/[^a-z0-9_.-]/gi, '').slice(0, 60) || 'app';
}

export function logEvent(
  level: EventLevel,
  source: string,
  message: string,
  context: Record<string, any> = {},
  tenantId?: string | null
): void {
  const safeMessage = String(message || '').slice(0, 1000);
  // Keep dev visibility without noisy stack traces in logs.
  const line = `[${level}] ${source}: ${safeMessage}`;
  if (level === 'error') console.error(line);
  else if (level === 'warn') console.warn(line);
  void pool
    .query(
      `INSERT INTO system_events (tenant_id, level, source, message, context)
       VALUES ($1, $2, $3, $4, $5)`,
      [tenantId || null, level, clean(source), safeMessage, JSON.stringify(context || {})]
    )
    .catch(() => {});
}

export function recordEvent(input: SystemEventInput): void {
  logEvent(input.level || 'info', input.source, input.message, input.context || {}, input.tenantId);
}

// Recent system events, tenant-scoped when a tenantId is supplied.
export async function listEvents(opts: { tenantId?: string | null; level?: string; limit?: number } = {}) {
  const limit = Math.min(Math.max(Number(opts.limit) || 50, 1), 200);
  const params: any[] = [limit];
  const where: string[] = [];
  if (opts.tenantId) {
    params.push(opts.tenantId);
    where.push(`(tenant_id = $${params.length} OR tenant_id IS NULL)`);
  }
  if (opts.level && ['debug', 'info', 'warn', 'error'].includes(opts.level)) {
    params.push(opts.level);
    where.push(`level = $${params.length}`);
  }
  try {
    const res = await pool.query(
      `SELECT id, tenant_id, level, source, message, context, created_at
       FROM system_events
       ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
       ORDER BY created_at DESC LIMIT $1`,
      params
    );
    return res.rows;
  } catch {
    return [];
  }
}

// Aggregate operational health for the Command & Health Centre.
export async function getHealthSnapshot(tenantId?: string | null) {
  const safe = async <T>(p: Promise<any>, fallback: T): Promise<T> => {
    try {
      return (await p) as T;
    } catch {
      return fallback;
    }
  };
  const [dbOk, heartbeats, followups, runs, usage, events, queued] = await Promise.all([
    safe(pool.query('SELECT NOW() AS now'), { rows: [{ now: null }] }),
    safe(pool.query('SELECT worker_name, last_seen_at, meta FROM worker_heartbeats ORDER BY last_seen_at DESC LIMIT 10'), { rows: [] }),
    safe(
      tenantId
        ? pool.query(
            `SELECT
               COUNT(*) FILTER (WHERE status = 'pending' AND scheduled_at <= NOW())::int AS due,
               COUNT(*) FILTER (WHERE status = 'pending')::int AS pending,
               COUNT(*) FILTER (WHERE status = 'failed')::int AS failed
             FROM follow_ups WHERE tenant_id = $1`,
            [tenantId]
          )
        : pool.query(
            `SELECT
               COUNT(*) FILTER (WHERE status = 'pending' AND scheduled_at <= NOW())::int AS due,
               COUNT(*) FILTER (WHERE status = 'pending')::int AS pending,
               COUNT(*) FILTER (WHERE status = 'failed')::int AS failed
             FROM follow_ups`
          ),
      { rows: [{}] }
    ),
    safe(
      tenantId
        ? pool.query(
            `SELECT
               COUNT(*) FILTER (WHERE status = 'queued')::int AS queued,
               COUNT(*) FILTER (WHERE status = 'waiting')::int AS waiting,
               COUNT(*) FILTER (WHERE status = 'running')::int AS running,
               COUNT(*) FILTER (WHERE status = 'failed')::int AS failed,
               COUNT(*) FILTER (WHERE status = 'completed' AND finished_at >= NOW() - INTERVAL '24 hours')::int AS completed_24h
             FROM workflow_runs WHERE tenant_id = $1`,
            [tenantId]
          )
        : pool.query(
            `SELECT
               COUNT(*) FILTER (WHERE status = 'queued')::int AS queued,
               COUNT(*) FILTER (WHERE status = 'waiting')::int AS waiting,
               COUNT(*) FILTER (WHERE status = 'running')::int AS running,
               COUNT(*) FILTER (WHERE status = 'failed')::int AS failed,
               COUNT(*) FILTER (WHERE status = 'completed' AND finished_at >= NOW() - INTERVAL '24 hours')::int AS completed_24h
             FROM workflow_runs`
          ),
      { rows: [{}] }
    ),
    safe(
      tenantId
        ? pool.query(
            `SELECT COUNT(*)::int AS calls,
                    COALESCE(SUM(cost_usd), 0)::float AS cost_usd,
                    COUNT(*) FILTER (WHERE status = 'failed')::int AS failed
             FROM ai_usage_events WHERE tenant_id = $1 AND created_at >= NOW() - INTERVAL '24 hours'`,
            [tenantId]
          )
        : pool.query(
            `SELECT COUNT(*)::int AS calls,
                    COALESCE(SUM(cost_usd), 0)::float AS cost_usd,
                    COUNT(*) FILTER (WHERE status = 'failed')::int AS failed
             FROM ai_usage_events WHERE created_at >= NOW() - INTERVAL '24 hours'`
          ),
      { rows: [{}] }
    ),
    safe(
      tenantId
        ? pool.query(
            `SELECT id, tenant_id, level, source, message, context, created_at
             FROM system_events WHERE tenant_id = $1 OR tenant_id IS NULL
             ORDER BY created_at DESC LIMIT 25`,
            [tenantId]
          )
        : pool.query(
            `SELECT id, tenant_id, level, source, message, context, created_at
             FROM system_events ORDER BY created_at DESC LIMIT 25`
          ),
      { rows: [] }
    ),
    safe(pool.query("SELECT COUNT(*)::int AS n FROM workflow_events WHERE created_at >= NOW() - INTERVAL '24 hours'"), {
      rows: [{ n: 0 }],
    }),
  ]);

  const now = Date.now();
  const workers = (heartbeats.rows || []).map((h: any) => {
    const ageMs = h.last_seen_at ? now - new Date(h.last_seen_at).getTime() : Infinity;
    return {
      name: h.worker_name,
      last_seen_at: h.last_seen_at,
      age_seconds: Number.isFinite(ageMs) ? Math.round(ageMs / 1000) : null,
      healthy: ageMs < 3 * 60 * 1000,
      meta: h.meta || {},
    };
  });
  const recentErrors = (events.rows || []).filter((e: any) => e.level === 'error').length;

  const runAgg = (runs.rows?.[0] || {}) as Record<string, any>;
  let status: 'ok' | 'degraded' | 'down' = 'ok';
  if (!dbOk.rows?.[0]?.now) status = 'down';
  else if (recentErrors > 5 || Number(runAgg.failed || 0) > 0) status = 'degraded';

  return {
    status,
    checked_at: new Date().toISOString(),
    database: { ok: Boolean(dbOk.rows?.[0]?.now), time: dbOk.rows?.[0]?.now || null },
    workers,
    worker_online: workers.some((w: any) => w.healthy),
    followups: followups.rows?.[0] || { due: 0, pending: 0, failed: 0 },
    workflows: runs.rows?.[0] || { queued: 0, waiting: 0, running: 0, failed: 0, completed_24h: 0 },
    ai_24h: usage.rows?.[0] || { calls: 0, cost_usd: 0, failed: 0 },
    events_24h: queued.rows?.[0]?.n || 0,
    recent_errors: recentErrors,
    events: events.rows || [],
  };
}
