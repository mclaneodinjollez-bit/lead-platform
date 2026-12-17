import { Pool, PoolClient, QueryResult, QueryResultRow } from 'pg';
import pool from './connection';

// Stage 1b tenant-scoped transaction helper.
//
// Every tenant-owned query must run inside `withTenant(tenantId, fn)`:
//   * opens a transaction on the runtime pool (a non-owner role when
//     APP_DATABASE_URL is configured, so RLS policies actually apply),
//   * sets the transaction-local `app.tenant_id` GUC read by the RLS
//     `tenant_isolation` policies,
//   * commits on success, rolls back on error.
//
// Without APP_DATABASE_URL it falls back to the default pool and still sets
// the GUC (harmless and ready for the restricted role).

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function makePool(): Pool | null {
  const url = process.env.APP_DATABASE_URL;
  if (!url) return null;
  const p = new Pool({
    connectionString: url,
    ssl: url.includes('neon.tech') ? { rejectUnauthorized: false } : false,
    max: 20,
    idleTimeoutMillis: 30000,
    connectionTimeoutMillis: 10000,
  });
  p.on('error', (err: Error) => console.error('App pool error:', err.message));
  return p;
}

const appPool = makePool();

export function runtimePool(): Pool {
  return appPool || pool;
}

export function hasRestrictedRole(): boolean {
  return Boolean(appPool);
}

export function assertTenantId(tenantId: unknown): asserts tenantId is string {
  if (typeof tenantId !== 'string' || !UUID_RE.test(tenantId)) {
    throw new Error('withTenant requires a valid tenant UUID');
  }
}

export async function withTenant<T>(
  tenantId: string,
  fn: (client: PoolClient) => Promise<T>
): Promise<T> {
  assertTenantId(tenantId);
  const client = await runtimePool().connect();
  try {
    await client.query('BEGIN');
    await client.query("SELECT set_config('app.tenant_id', $1, true)", [tenantId]);
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

export function tenantQuery<T extends QueryResultRow = any>(
  tenantId: string,
  text: string,
  params: any[] = []
): Promise<QueryResult<T>> {
  return withTenant(tenantId, (client) => client.query<T>(text, params));
}

// Cross-tenant platform administration (super_admin only) goes through an
// explicit audited transaction. The caller MUST write the audit event using the
// same client so elevated reads leave a trail. See routes/admin.ts.
export async function withPlatformAdmin<T>(
  actorUserId: string,
  reason: string,
  fn: (client: PoolClient) => Promise<T>
): Promise<T> {
  if (!actorUserId || !UUID_RE.test(actorUserId)) throw new Error('withPlatformAdmin requires an actor');
  if (!reason || reason.trim().length < 3) throw new Error('withPlatformAdmin requires an audit reason');
  const adminUrl = process.env.ADMIN_DATABASE_URL;
  if (!adminUrl) {
    throw new Error('ADMIN_DATABASE_URL is not configured; cross-tenant admin access is disabled');
  }
  const adminPool = new Pool({
    connectionString: adminUrl,
    ssl: adminUrl.includes('neon.tech') ? { rejectUnauthorized: false } : false,
  });
  const adminClient = await adminPool.connect();
  try {
    await adminClient.query('BEGIN');
    const result = await fn(adminClient);
    await adminClient
      .query(
        `INSERT INTO audit_logs (tenant_id, user_id, action, entity_type, details)
         VALUES (NULL, $1, 'admin.cross_tenant_access', 'platform', $2)`,
        [actorUserId, JSON.stringify({ reason })]
      )
      .catch(() => {});
    await adminClient.query('COMMIT');
    return result;
  } catch (err) {
    await adminClient.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    adminClient.release();
    await adminPool.end().catch(() => {});
  }
}
