-- ============================================================
-- Halo Halo platform migration — Stages 1b–11
-- Idempotent: every statement is safe to run more than once.
-- ============================================================

-- ---------- Stage 2/3: agent core extensions ----------
ALTER TABLE bot_agents ADD COLUMN IF NOT EXISTS description TEXT;
ALTER TABLE bot_agents ADD COLUMN IF NOT EXISTS channel VARCHAR(20) DEFAULT 'whatsapp';
ALTER TABLE bot_agents ADD COLUMN IF NOT EXISTS limits JSONB DEFAULT '{}'::jsonb;
ALTER TABLE bot_agents ADD COLUMN IF NOT EXISTS model_policy JSONB DEFAULT '{}'::jsonb;
ALTER TABLE bot_agents ADD COLUMN IF NOT EXISTS version INTEGER DEFAULT 1;

ALTER TABLE tenant_settings ADD COLUMN IF NOT EXISTS ai_routing_policy JSONB DEFAULT '{}'::jsonb;
ALTER TABLE tenant_settings ADD COLUMN IF NOT EXISTS ai_monthly_budget_usd NUMERIC(12,2);
ALTER TABLE tenant_settings ADD COLUMN IF NOT EXISTS ai_budget_hard_stop BOOLEAN DEFAULT TRUE;

-- Allow-listed tools per agent. Absent row = denied.
CREATE TABLE IF NOT EXISTS agent_tools (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  agent_id UUID NOT NULL REFERENCES bot_agents(id) ON DELETE CASCADE,
  tool_name VARCHAR(80) NOT NULL,
  enabled BOOLEAN NOT NULL DEFAULT FALSE,
  config JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (agent_id, tool_name)
);
CREATE INDEX IF NOT EXISTS idx_agent_tools_tenant ON agent_tools(tenant_id, agent_id);

CREATE TABLE IF NOT EXISTS agent_runs (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  agent_id UUID REFERENCES bot_agents(id) ON DELETE SET NULL,
  lead_id UUID REFERENCES leads(id) ON DELETE SET NULL,
  conversation_id UUID REFERENCES conversations(id) ON DELETE SET NULL,
  trigger VARCHAR(40) NOT NULL DEFAULT 'manual',
  status VARCHAR(20) NOT NULL DEFAULT 'running' CHECK (status IN ('running','completed','failed','blocked')),
  input TEXT,
  output TEXT,
  provider VARCHAR(40),
  model VARCHAR(160),
  actions_count INTEGER NOT NULL DEFAULT 0,
  error TEXT,
  started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  finished_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_agent_runs_tenant ON agent_runs(tenant_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_agent_runs_agent ON agent_runs(agent_id, created_at DESC);

CREATE TABLE IF NOT EXISTS agent_actions (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  run_id UUID NOT NULL REFERENCES agent_runs(id) ON DELETE CASCADE,
  agent_id UUID REFERENCES bot_agents(id) ON DELETE SET NULL,
  tool_name VARCHAR(80) NOT NULL,
  arguments JSONB NOT NULL DEFAULT '{}'::jsonb,
  result JSONB,
  status VARCHAR(20) NOT NULL DEFAULT 'completed' CHECK (status IN ('completed','denied','failed')),
  error TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_agent_actions_run ON agent_actions(run_id, created_at);
CREATE INDEX IF NOT EXISTS idx_agent_actions_tenant ON agent_actions(tenant_id, created_at DESC);

CREATE TABLE IF NOT EXISTS handover_requests (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  lead_id UUID REFERENCES leads(id) ON DELETE SET NULL,
  conversation_id UUID REFERENCES conversations(id) ON DELETE SET NULL,
  agent_id UUID REFERENCES bot_agents(id) ON DELETE SET NULL,
  run_id UUID REFERENCES agent_runs(id) ON DELETE SET NULL,
  reason TEXT NOT NULL DEFAULT 'Lead asked for a human',
  status VARCHAR(20) NOT NULL DEFAULT 'open' CHECK (status IN ('open','assigned','resolved')),
  assigned_to UUID REFERENCES users(id) ON DELETE SET NULL,
  requested_by VARCHAR(30) NOT NULL DEFAULT 'agent',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  assigned_at TIMESTAMPTZ,
  resolved_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_handovers_tenant_status ON handover_requests(tenant_id, status, created_at DESC);
ALTER TABLE handover_requests ADD COLUMN IF NOT EXISTS resolved_by UUID REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE handover_requests ADD COLUMN IF NOT EXISTS resolution_note TEXT;

-- ---------- Stage 3: model router / cost ledger ----------
CREATE TABLE IF NOT EXISTS ai_usage_events (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  agent_id UUID REFERENCES bot_agents(id) ON DELETE SET NULL,
  conversation_id UUID REFERENCES conversations(id) ON DELETE SET NULL,
  run_id UUID REFERENCES agent_runs(id) ON DELETE SET NULL,
  provider VARCHAR(40),
  model VARCHAR(160),
  tokens_in INTEGER NOT NULL DEFAULT 0,
  tokens_out INTEGER NOT NULL DEFAULT 0,
  cost_usd NUMERIC(12,6) NOT NULL DEFAULT 0,
  latency_ms INTEGER NOT NULL DEFAULT 0,
  status VARCHAR(20) NOT NULL DEFAULT 'success' CHECK (status IN ('success','failed','blocked')),
  fallback_from VARCHAR(160),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_ai_usage_events_tenant_created ON ai_usage_events(tenant_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_ai_usage_events_provider ON ai_usage_events(provider, created_at DESC);

CREATE TABLE IF NOT EXISTS model_prices (
  model VARCHAR(160) PRIMARY KEY,
  provider VARCHAR(40),
  input_per_1m NUMERIC(12,4) NOT NULL DEFAULT 0,
  output_per_1m NUMERIC(12,4) NOT NULL DEFAULT 0,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS tenant_budgets (
  tenant_id UUID PRIMARY KEY REFERENCES tenants(id) ON DELETE CASCADE,
  monthly_budget_usd NUMERIC(12,2) NOT NULL DEFAULT 10,
  alert_threshold_pct INTEGER NOT NULL DEFAULT 80 CHECK (alert_threshold_pct BETWEEN 1 AND 100),
  hard_stop BOOLEAN NOT NULL DEFAULT TRUE,
  alert_sent_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ---------- Stage 4: knowledge retrieval (pgvector optional) ----------
CREATE TABLE IF NOT EXISTS knowledge_chunks (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  knowledge_item_id UUID NOT NULL REFERENCES knowledge_items(id) ON DELETE CASCADE,
  chunk_index INTEGER NOT NULL,
  content TEXT NOT NULL,
  tokens INTEGER NOT NULL DEFAULT 0,
  embedding_model VARCHAR(120),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (knowledge_item_id, chunk_index)
);
CREATE INDEX IF NOT EXISTS idx_knowledge_chunks_tenant ON knowledge_chunks(tenant_id, knowledge_item_id);

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'vector') THEN
    EXECUTE 'ALTER TABLE knowledge_chunks ADD COLUMN IF NOT EXISTS embedding vector(1536)';
    BEGIN
      EXECUTE 'CREATE INDEX IF NOT EXISTS idx_knowledge_chunks_embedding ON knowledge_chunks USING hnsw (embedding vector_cosine_ops)';
    EXCEPTION WHEN others THEN
      NULL; -- older pgvector without HNSW; exact scan still works
    END;
  END IF;
END $$;

-- ---------- Stage 5: automation engine ----------
CREATE TABLE IF NOT EXISTS workflows (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  name VARCHAR(150) NOT NULL,
  description TEXT,
  status VARCHAR(20) NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','active','paused')),
  trigger_type VARCHAR(40) NOT NULL DEFAULT 'manual',
  trigger_config JSONB NOT NULL DEFAULT '{}'::jsonb,
  definition JSONB NOT NULL DEFAULT '{"steps":[]}'::jsonb,
  version INTEGER NOT NULL DEFAULT 1,
  created_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_workflows_tenant ON workflows(tenant_id, status);
CREATE INDEX IF NOT EXISTS idx_workflows_trigger ON workflows(tenant_id, trigger_type) WHERE status = 'active';

CREATE TABLE IF NOT EXISTS workflow_events (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  event_type VARCHAR(50) NOT NULL,
  event_key VARCHAR(200) NOT NULL,
  payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (tenant_id, event_type, event_key)
);

CREATE TABLE IF NOT EXISTS workflow_runs (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  workflow_id UUID NOT NULL REFERENCES workflows(id) ON DELETE CASCADE,
  event_id UUID REFERENCES workflow_events(id) ON DELETE SET NULL,
  status VARCHAR(20) NOT NULL DEFAULT 'queued' CHECK (status IN ('queued','running','waiting','completed','failed','cancelled')),
  current_step INTEGER NOT NULL DEFAULT 0,
  context JSONB NOT NULL DEFAULT '{}'::jsonb,
  dedupe_key VARCHAR(255),
  scheduled_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  locked_until TIMESTAMPTZ,
  attempts INTEGER NOT NULL DEFAULT 0,
  error TEXT,
  started_at TIMESTAMPTZ,
  finished_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (workflow_id, dedupe_key)
);
CREATE INDEX IF NOT EXISTS idx_workflow_runs_due ON workflow_runs(status, scheduled_at);
CREATE INDEX IF NOT EXISTS idx_workflow_runs_tenant ON workflow_runs(tenant_id, created_at DESC);

CREATE TABLE IF NOT EXISTS workflow_steps (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  run_id UUID NOT NULL REFERENCES workflow_runs(id) ON DELETE CASCADE,
  step_index INTEGER NOT NULL,
  step_type VARCHAR(40) NOT NULL,
  status VARCHAR(20) NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','running','completed','failed','skipped','waiting')),
  input JSONB,
  output JSONB,
  error TEXT,
  attempts INTEGER NOT NULL DEFAULT 0,
  started_at TIMESTAMPTZ,
  finished_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (run_id, step_index)
);
CREATE INDEX IF NOT EXISTS idx_workflow_steps_run ON workflow_steps(run_id, step_index);

-- Idempotency ledger for side-effecting steps (a retried run never double-sends).
CREATE TABLE IF NOT EXISTS workflow_deliveries (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  run_id UUID NOT NULL REFERENCES workflow_runs(id) ON DELETE CASCADE,
  step_index INTEGER NOT NULL,
  idempotency_key VARCHAR(255) NOT NULL UNIQUE,
  status VARCHAR(20) NOT NULL DEFAULT 'sending' CHECK (status IN ('sending','sent','failed')),
  response JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ---------- Stage 6: integration marketplace ----------
CREATE TABLE IF NOT EXISTS integration_connections (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  provider VARCHAR(50) NOT NULL,
  connection_name VARCHAR(120),
  status VARCHAR(20) NOT NULL DEFAULT 'configured' CHECK (status IN ('configured','connected','error','disabled')),
  config JSONB NOT NULL DEFAULT '{}'::jsonb,
  credentials_encrypted TEXT,
  last_checked_at TIMESTAMPTZ,
  last_error TEXT,
  connected_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (tenant_id, provider)
);

-- ---------- Stage 7/8: worker + observability ----------
CREATE TABLE IF NOT EXISTS worker_heartbeats (
  worker_name VARCHAR(80) PRIMARY KEY,
  last_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  status VARCHAR(20) NOT NULL DEFAULT 'ok',
  meta JSONB NOT NULL DEFAULT '{}'::jsonb
);
ALTER TABLE worker_heartbeats ADD COLUMN IF NOT EXISTS status VARCHAR(20) NOT NULL DEFAULT 'ok';

CREATE TABLE IF NOT EXISTS system_events (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  tenant_id UUID REFERENCES tenants(id) ON DELETE SET NULL,
  level VARCHAR(10) NOT NULL DEFAULT 'info' CHECK (level IN ('debug','info','warn','error')),
  source VARCHAR(60) NOT NULL,
  message TEXT NOT NULL,
  context JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_system_events_created ON system_events(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_system_events_tenant ON system_events(tenant_id, created_at DESC);

-- ---------- Stage 10: plan entitlements ----------
CREATE TABLE IF NOT EXISTS plan_entitlements (
  plan VARCHAR(30) PRIMARY KEY,
  leads_limit INTEGER,
  ai_calls_monthly INTEGER,
  workflows_limit INTEGER,
  marketplace_limit INTEGER,
  storage_mb INTEGER,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
INSERT INTO plan_entitlements (plan, leads_limit, ai_calls_monthly, workflows_limit, marketplace_limit, storage_mb) VALUES
  ('free', 100, 1000, 1, 1, 100),
  ('starter', 1000, 5000, 5, 3, 1024),
  ('growth', 5000, 20000, 20, 10, 5120),
  ('pro', NULL, NULL, NULL, NULL, 20480)
ON CONFLICT (plan) DO NOTHING;

-- ---------- Stage 11: AI lab / evaluation ----------
CREATE TABLE IF NOT EXISTS eval_cases (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  name VARCHAR(150) NOT NULL,
  input TEXT NOT NULL,
  expected TEXT,
  rubric JSONB NOT NULL DEFAULT '{}'::jsonb,
  agent_id UUID REFERENCES bot_agents(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_eval_cases_tenant ON eval_cases(tenant_id, created_at DESC);

CREATE TABLE IF NOT EXISTS eval_runs (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  case_id UUID NOT NULL REFERENCES eval_cases(id) ON DELETE CASCADE,
  agent_id UUID REFERENCES bot_agents(id) ON DELETE SET NULL,
  provider VARCHAR(40),
  model VARCHAR(160),
  output TEXT,
  score NUMERIC(5,2) NOT NULL DEFAULT 0,
  passed BOOLEAN NOT NULL DEFAULT FALSE,
  latency_ms INTEGER NOT NULL DEFAULT 0,
  cost_usd NUMERIC(12,6) NOT NULL DEFAULT 0,
  notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_eval_runs_tenant ON eval_runs(tenant_id, created_at DESC);

-- Default model prices (USD per 1M tokens, editable by super admin in Model Centre).
INSERT INTO model_prices (model, provider, input_per_1m, output_per_1m) VALUES
  ('gpt-4o-mini', 'openai', 0.15, 0.60),
  ('llama-3.3-70b-versatile', 'groq', 0.59, 0.79),
  ('llama-3.1-8b-instant', 'groq', 0.05, 0.08),
  ('gemini-2.0-flash', 'gemini', 0.10, 0.40),
  ('qwen3:8b', 'ollama', 0, 0)
ON CONFLICT (model) DO NOTHING;
