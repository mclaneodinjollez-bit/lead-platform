// Print the current RLS state of the database. Read-only.
// Usage: npm run migrate:status   (needs DATABASE_URL)
import pool from './connection';
import dotenv from 'dotenv';

dotenv.config();

const EXPECTED = [
  'tenants', 'users', 'tenant_settings', 'leads', 'conversations', 'messages',
  'requirements', 'lead_requirements', 'follow_ups', 'email_logs', 'audit_logs',
  'documents', 'lead_activities', 'ai_usage_daily', 'knowledge_items',
  'bot_agents', 'team_invitations', 'file_blobs',
];

async function main() {
  const who = await pool.query(
    `SELECT current_user AS role,
            (SELECT rolsuper FROM pg_roles WHERE rolname = current_user) AS superuser,
            (SELECT rolbypassrls FROM pg_roles WHERE rolname = current_user) AS bypassrls`
  );
  console.log('connected as:', who.rows[0]);

  const rows = await pool.query(
    `SELECT c.relname,
            c.relrowsecurity AS rls,
            c.relforcerowsecurity AS forced,
            (SELECT COUNT(*)::int FROM pg_policies p WHERE p.schemaname = 'public' AND p.tablename = c.relname) AS policies,
            pg_get_userbyid(c.relowner) AS owner
     FROM pg_class c
     WHERE c.relnamespace = 'public'::regnamespace AND c.relkind = 'r'
     ORDER BY c.relname`
  );

  const byName = new Map(rows.rows.map((r: any) => [r.relname, r]));
  let problems = 0;
  for (const name of EXPECTED) {
    const r: any = byName.get(name);
    if (!r) {
      console.log(`MISSING TABLE  ${name}`);
      problems++;
      continue;
    }
    const ok = r.rls && r.policies > 0 && !r.forced;
    if (!ok) problems++;
    console.log(
      `${ok ? 'ok ' : '!! '} ${name.padEnd(20)} rls=${r.rls} forced=${r.forced} policies=${r.policies} owner=${r.owner}`
    );
  }

  const fn = await pool.query(`SELECT COUNT(*)::int AS n FROM pg_proc WHERE proname = 'app_current_tenant'`);
  console.log('app_current_tenant() present:', fn.rows[0].n > 0);

  const forcedAny = rows.rows.filter((r: any) => r.forced).length;
  console.log(`tables with FORCE enabled: ${forcedAny} (expected 0 in dark mode)`);
  console.log(problems === 0 ? 'RESULT: stage 1a dark RLS in place.' : `RESULT: ${problems} table(s) need attention.`);
  await pool.end();
  process.exit(problems === 0 ? 0 : 1);
}

main().catch((err) => {
  console.error('RLS status check failed:', err?.message || err);
  process.exit(1);
});
