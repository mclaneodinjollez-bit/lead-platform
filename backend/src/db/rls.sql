-- ============================================================
-- RLS Stage 1a — DARK rollout (safe to run repeatedly)
--
-- What this does
--   * Creates the helper app_current_tenant() used by every policy.
--   * Enables ROW LEVEL SECURITY and creates a tenant policy on every
--     tenant-owned table and on `tenants` itself.
--
-- Why it is "dark" / no behaviour change yet
--   * RLS is enabled WITHOUT `FORCE ROW LEVEL SECURITY`. The table owner
--     (the role the app connects as today) bypasses RLS, so all existing
--     queries keep working exactly as before.
--   * The guard below refuses to run if the current role is NOT the owner
--     of every listed table (and cannot bypass RLS) — because in that case
--     enabling RLS would immediately hide rows. It aborts before changing
--     anything.
--
-- What comes next (not in this file)
--   Stage 1b: app connects as a non-owner role; new db/tenant.ts runs
--             `SET LOCAL app.tenant_id = <uuid>` inside a transaction.
--   Stage 1c: FORCE ROW LEVEL SECURITY is switched on only after all
--             query paths go through the tenant transaction helper, and
--             auth-bootstrap reads (login by email, invite/verify by token)
--             go through SECURITY DEFINER functions.
--
-- Deliberately excluded
--   * platform_config  — global, super-admin only, no tenant column.
--   * email_verifications — keyed by user_id only; covered in Stage 1b
--     via a definer function / join policy.
--
-- Idempotent: ENABLE is idempotent, policies are dropped and recreated.
-- ============================================================

BEGIN;

-- Current tenant id for this transaction. NULL when unset or malformed,
-- so a missing setting shows NO rows instead of failing open.
CREATE OR REPLACE FUNCTION app_current_tenant() RETURNS uuid
LANGUAGE plpgsql STABLE AS $$
DECLARE
  raw text;
  v uuid;
BEGIN
  raw := NULLIF(btrim(current_setting('app.tenant_id', true)), '');
  IF raw IS NULL THEN
    RETURN NULL;
  END IF;
  BEGIN
    v := raw::uuid;
  EXCEPTION WHEN others THEN
    RETURN NULL;
  END;
  RETURN v;
END $$;

-- Guard: abort the whole transaction unless the current role can bypass
-- RLS (owner or BYPASSRLS) so this script can only ever land "dark".
DO $$
DECLARE
  v_tables text[] := ARRAY[
    'tenants', 'users', 'tenant_settings', 'leads', 'conversations', 'messages',
    'requirements', 'lead_requirements', 'follow_ups', 'email_logs', 'audit_logs',
    'documents', 'lead_activities', 'ai_usage_daily', 'knowledge_items',
    'bot_agents', 'team_invitations', 'file_blobs'
  ];
  v_missing text;
  v_not_owner text;
  v_can_bypass boolean;
BEGIN
  SELECT string_agg(t, ', ' ORDER BY t) INTO v_missing
  FROM unnest(v_tables) AS t
  WHERE NOT EXISTS (
    SELECT 1 FROM pg_tables pt WHERE pt.schemaname = 'public' AND pt.tablename = t
  );
  IF v_missing IS NOT NULL THEN
    RAISE EXCEPTION 'RLS 1a aborted: table(s) not found: %', v_missing;
  END IF;

  SELECT rolsuper OR rolbypassrls INTO v_can_bypass
  FROM pg_roles WHERE rolname = current_user;

  SELECT string_agg(pt.tablename, ', ' ORDER BY pt.tablename) INTO v_not_owner
  FROM pg_tables pt
  WHERE pt.schemaname = 'public'
    AND pt.tablename = ANY (v_tables)
    AND pt.tableowner <> current_user;

  IF v_not_owner IS NOT NULL AND NOT COALESCE(v_can_bypass, false) THEN
    RAISE EXCEPTION
      'RLS 1a aborted: role % does not own [%] and cannot bypass RLS. Enabling RLS here would hide rows. Run as the table owner.',
      current_user, v_not_owner;
  END IF;
END $$;

-- ---------- tenants (keyed by id) ----------
ALTER TABLE tenants ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON tenants;
CREATE POLICY tenant_isolation ON tenants
  FOR ALL
  USING (id = app_current_tenant())
  WITH CHECK (id = app_current_tenant());

-- ---------- tenant_id tables ----------
ALTER TABLE users ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON users;
CREATE POLICY tenant_isolation ON users
  FOR ALL
  USING (tenant_id = app_current_tenant())
  WITH CHECK (tenant_id = app_current_tenant());

ALTER TABLE tenant_settings ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON tenant_settings;
CREATE POLICY tenant_isolation ON tenant_settings
  FOR ALL
  USING (tenant_id = app_current_tenant())
  WITH CHECK (tenant_id = app_current_tenant());

ALTER TABLE leads ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON leads;
CREATE POLICY tenant_isolation ON leads
  FOR ALL
  USING (tenant_id = app_current_tenant())
  WITH CHECK (tenant_id = app_current_tenant());

ALTER TABLE conversations ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON conversations;
CREATE POLICY tenant_isolation ON conversations
  FOR ALL
  USING (tenant_id = app_current_tenant())
  WITH CHECK (tenant_id = app_current_tenant());

ALTER TABLE messages ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON messages;
CREATE POLICY tenant_isolation ON messages
  FOR ALL
  USING (tenant_id = app_current_tenant())
  WITH CHECK (tenant_id = app_current_tenant());

ALTER TABLE requirements ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON requirements;
CREATE POLICY tenant_isolation ON requirements
  FOR ALL
  USING (tenant_id = app_current_tenant())
  WITH CHECK (tenant_id = app_current_tenant());

ALTER TABLE lead_requirements ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON lead_requirements;
CREATE POLICY tenant_isolation ON lead_requirements
  FOR ALL
  USING (tenant_id = app_current_tenant())
  WITH CHECK (tenant_id = app_current_tenant());

ALTER TABLE follow_ups ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON follow_ups;
CREATE POLICY tenant_isolation ON follow_ups
  FOR ALL
  USING (tenant_id = app_current_tenant())
  WITH CHECK (tenant_id = app_current_tenant());

ALTER TABLE email_logs ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON email_logs;
CREATE POLICY tenant_isolation ON email_logs
  FOR ALL
  USING (tenant_id = app_current_tenant())
  WITH CHECK (tenant_id = app_current_tenant());

ALTER TABLE audit_logs ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON audit_logs;
CREATE POLICY tenant_isolation ON audit_logs
  FOR ALL
  USING (tenant_id = app_current_tenant())
  WITH CHECK (tenant_id = app_current_tenant());

ALTER TABLE documents ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON documents;
CREATE POLICY tenant_isolation ON documents
  FOR ALL
  USING (tenant_id = app_current_tenant())
  WITH CHECK (tenant_id = app_current_tenant());

ALTER TABLE lead_activities ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON lead_activities;
CREATE POLICY tenant_isolation ON lead_activities
  FOR ALL
  USING (tenant_id = app_current_tenant())
  WITH CHECK (tenant_id = app_current_tenant());

ALTER TABLE ai_usage_daily ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON ai_usage_daily;
CREATE POLICY tenant_isolation ON ai_usage_daily
  FOR ALL
  USING (tenant_id = app_current_tenant())
  WITH CHECK (tenant_id = app_current_tenant());

ALTER TABLE knowledge_items ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON knowledge_items;
CREATE POLICY tenant_isolation ON knowledge_items
  FOR ALL
  USING (tenant_id = app_current_tenant())
  WITH CHECK (tenant_id = app_current_tenant());

ALTER TABLE bot_agents ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON bot_agents;
CREATE POLICY tenant_isolation ON bot_agents
  FOR ALL
  USING (tenant_id = app_current_tenant())
  WITH CHECK (tenant_id = app_current_tenant());

ALTER TABLE team_invitations ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON team_invitations;
CREATE POLICY tenant_isolation ON team_invitations
  FOR ALL
  USING (tenant_id = app_current_tenant())
  WITH CHECK (tenant_id = app_current_tenant());

ALTER TABLE file_blobs ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON file_blobs;
CREATE POLICY tenant_isolation ON file_blobs
  FOR ALL
  USING (tenant_id = app_current_tenant())
  WITH CHECK (tenant_id = app_current_tenant());

-- ---------- Dynamic coverage for any newer tenant-owned tables ----------
-- Enables RLS + a tenant policy on every public table with a tenant_id column
-- that was not explicitly covered above. Tables listed above are skipped
-- (already handled). Dark mode: FORCE stays off.
DO $$
DECLARE
  r record;
BEGIN
  FOR r IN
    SELECT c.relname AS tablename
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    JOIN pg_attribute a ON a.attrelid = c.oid AND a.attname = 'tenant_id' AND a.attnum > 0 AND NOT a.attisdropped
    WHERE n.nspname = 'public' AND c.relkind = 'r'
      AND c.relname NOT IN (
        'tenants', 'users', 'tenant_settings', 'leads', 'conversations', 'messages',
        'requirements', 'lead_requirements', 'follow_ups', 'email_logs', 'audit_logs',
        'documents', 'lead_activities', 'ai_usage_daily', 'knowledge_items',
        'bot_agents', 'team_invitations', 'file_blobs'
      )
  LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', r.tablename);
    EXECUTE format('DROP POLICY IF EXISTS tenant_isolation ON %I', r.tablename);
    EXECUTE format(
      'CREATE POLICY tenant_isolation ON %I FOR ALL USING (tenant_id = app_current_tenant()) WITH CHECK (tenant_id = app_current_tenant())',
      r.tablename
    );
  END LOOP;
END $$;

COMMIT;

-- Verification (run after):
--   SELECT relname, relrowsecurity, relforcerowsecurity
--   FROM pg_class WHERE relnamespace = 'public'::regnamespace AND relkind = 'r'
--   ORDER BY relname;
-- Expected after 1a: relrowsecurity = true on the 18 tables above,
--                    relforcerowsecurity = false everywhere.
