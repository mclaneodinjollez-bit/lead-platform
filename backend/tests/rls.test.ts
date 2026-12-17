import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

// Static checks on the Stage 1a RLS script. No database needed.
// They guard the two properties that make 1a safe to ship:
//   * every tenant-owned table is covered,
//   * nothing turns on FORCE (which would change behaviour without 1b/1c).

const dbDir = path.join(__dirname, '..', 'src', 'db');
const schemaSql = fs.readFileSync(path.join(dbDir, 'schema.sql'), 'utf8');
const rlsSql = fs.readFileSync(path.join(dbDir, 'rls.sql'), 'utf8');
const rlsCode = rlsSql
  .split(/\r?\n/)
  .map((line) => line.replace(/--.*$/, ''))
  .join('\n');

function tablesWithTenantColumn(sql: string): string[] {
  const out = new Set<string>();
  const re = /CREATE TABLE IF NOT EXISTS\s+(\w+)\s*\(([\s\S]*?)\n\);/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(sql))) {
    if (/\btenant_id\b/.test(m[2])) out.add(m[1]);
  }
  for (const a of sql.matchAll(/ALTER TABLE\s+(\w+)\s+ADD COLUMN IF NOT EXISTS\s+tenant_id\b/gi)) {
    out.add(a[1]);
  }
  return [...out].sort();
}

const tenantTables = tablesWithTenantColumn(schemaSql);

test('RLS 1a covers every table that has a tenant_id column', () => {
  assert.ok(tenantTables.length >= 15, `expected many tenant tables, found ${tenantTables.length}`);
  for (const table of tenantTables) {
    assert.match(
      rlsCode,
      new RegExp(`ALTER TABLE\\s+${table}\\s+ENABLE ROW LEVEL SECURITY;`, 'i'),
      `${table} must have RLS enabled`
    );
    assert.match(
      rlsCode,
      new RegExp(`CREATE POLICY\\s+tenant_isolation\\s+ON\\s+${table}\\b`, 'i'),
      `${table} must have a tenant_isolation policy`
    );
  }
});

test('RLS 1a also scopes the tenants table by id', () => {
  assert.match(rlsCode, /ALTER TABLE\s+tenants\s+ENABLE ROW LEVEL SECURITY;/i);
  assert.match(rlsCode, /CREATE POLICY\s+tenant_isolation\s+ON\s+tenants\b[\s\S]*?USING\s*\(\s*id\s*=\s*app_current_tenant\(\)\s*\)/i);
});

test('RLS 1a policies compare tenant_id to app_current_tenant() on both USING and WITH CHECK', () => {
  const policies = [...rlsCode.matchAll(/CREATE POLICY\s+tenant_isolation\s+ON\s+(\w+)([\s\S]*?);/gi)];
  assert.equal(
    policies.length,
    tenantTables.length + 1,
    'one policy per tenant_id table plus tenants'
  );
  for (const [, table, body] of policies) {
    const col = table === 'tenants' ? 'id' : 'tenant_id';
    assert.match(body, new RegExp(`USING\\s*\\(\\s*${col}\\s*=\\s*app_current_tenant\\(\\)\\s*\\)`, 'i'), `${table} USING`);
    assert.match(body, new RegExp(`WITH CHECK\\s*\\(\\s*${col}\\s*=\\s*app_current_tenant\\(\\)\\s*\\)`, 'i'), `${table} WITH CHECK`);
  }
});

test('RLS 1a stays dark: FORCE ROW LEVEL SECURITY is never executed', () => {
  assert.doesNotMatch(rlsCode, /FORCE\s+ROW\s+LEVEL\s+SECURITY/i);
});

test('RLS 1a is idempotent: every policy is dropped before it is created', () => {
  const creates = [...rlsCode.matchAll(/CREATE POLICY\s+(\w+)\s+ON\s+(\w+)/gi)];
  assert.ok(creates.length > 0);
  for (const [, name, table] of creates) {
    assert.match(
      rlsCode,
      new RegExp(`DROP POLICY IF EXISTS\\s+${name}\\s+ON\\s+${table};`, 'i'),
      `missing DROP POLICY IF EXISTS ${name} ON ${table}`
    );
  }
});

test('RLS 1a aborts when the role could not bypass RLS', () => {
  assert.match(rlsCode, /tableowner\s*<>\s*current_user/i);
  assert.match(rlsCode, /rolsuper\s+OR\s+rolbypassrls/i);
  assert.match(rlsCode, /RAISE EXCEPTION/i);
  assert.match(rlsCode, /^\s*BEGIN;/m);
  assert.match(rlsCode, /^\s*COMMIT;/m);
});

test('app_current_tenant() fails closed (NULL) when unset or malformed', () => {
  assert.match(rlsCode, /CREATE OR REPLACE FUNCTION\s+app_current_tenant\(\)\s+RETURNS\s+uuid/i);
  assert.match(rlsCode, /NULLIF\s*\(\s*btrim\s*\(\s*current_setting\s*\(\s*'app\.tenant_id'\s*,\s*true\s*\)\s*\)\s*,\s*''\s*\)/i);
  assert.match(rlsCode, /EXCEPTION WHEN others THEN\s+RETURN NULL/i);
});
