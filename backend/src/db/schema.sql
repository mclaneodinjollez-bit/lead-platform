-- ============================================================
-- WhatsApp Lead Acquisition & Conversion Platform
-- Database Schema (PostgreSQL 16+)
-- Multi-tenant with strict isolation
-- ============================================================

-- Enable UUID extension
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";
CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- ============================================================
-- TENANTS (Businesses)
-- ============================================================
CREATE TABLE IF NOT EXISTS tenants (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    name VARCHAR(255) NOT NULL,
    slug VARCHAR(100) UNIQUE NOT NULL,
    logo_url TEXT,
    primary_color VARCHAR(20) DEFAULT '#25D366',
    secondary_color VARCHAR(20) DEFAULT '#128C7E',
    website_url TEXT,
    industry VARCHAR(100),
    timezone VARCHAR(50) DEFAULT 'UTC',
    locale VARCHAR(10) DEFAULT 'en',
    status VARCHAR(20) DEFAULT 'active' CHECK (status IN ('active', 'suspended', 'trial', 'cancelled')),
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- ============================================================
-- USERS (Staff accounts with RBAC)
-- ============================================================
CREATE TABLE IF NOT EXISTS users (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    tenant_id UUID REFERENCES tenants(id) ON DELETE CASCADE,
    email VARCHAR(255) UNIQUE NOT NULL,
    password_hash VARCHAR(255) NOT NULL,
    first_name VARCHAR(100) NOT NULL,
    last_name VARCHAR(100) NOT NULL,
    phone VARCHAR(30),
    role VARCHAR(30) NOT NULL DEFAULT 'sales_rep' CHECK (role IN ('super_admin', 'admin', 'sales_manager', 'sales_rep', 'viewer')),
    is_active BOOLEAN DEFAULT TRUE,
    last_login_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_users_tenant ON users(tenant_id);
CREATE INDEX IF NOT EXISTS idx_users_email ON users(email);

-- ============================================================
-- TENANT SETTINGS (Configuration per business)
-- ============================================================
CREATE TABLE IF NOT EXISTS tenant_settings (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    tenant_id UUID UNIQUE REFERENCES tenants(id) ON DELETE CASCADE,
    -- WhatsApp (Evolution API / Cloud API)
    whatsapp_instance_name VARCHAR(100),
    whatsapp_api_url TEXT,
    whatsapp_api_key TEXT, -- encrypted at app layer
    whatsapp_phone_number VARCHAR(30),
    whatsapp_webhook_secret TEXT,
    whatsapp_connection_type VARCHAR(20) DEFAULT 'cloud_api' CHECK (whatsapp_connection_type IN ('cloud_api', 'baileys')),
    -- Email (SMTP)
    smtp_host VARCHAR(255),
    smtp_port INTEGER DEFAULT 587,
    smtp_user VARCHAR(255),
    smtp_password TEXT, -- encrypted at app layer
    smtp_from_name VARCHAR(100),
    smtp_from_email VARCHAR(255),
    smtp_secure BOOLEAN DEFAULT FALSE,
    -- AI (Dify / OpenAI-compatible)
    ai_provider VARCHAR(30) DEFAULT 'openai' CHECK (ai_provider IN ('openai', 'dify', 'ollama', 'custom')),
    ai_api_url TEXT,
    ai_api_key TEXT, -- encrypted at app layer
    ai_model VARCHAR(100) DEFAULT 'gpt-4o-mini',
    ai_system_prompt TEXT,
    ai_knowledge_base_id VARCHAR(100),
    ai_temperature NUMERIC(3,2) DEFAULT 0.70,
    ai_max_tokens INTEGER DEFAULT 500,
    -- Follow-up rules (JSON)
    followup_rules JSONB DEFAULT '{"first_hours":24,"second_days":3,"third_days":7,"max_followups":5,"stop_on_reply":true,"stop_on_optout":true}'::jsonb,
    -- Business hours
    business_hours JSONB DEFAULT '{"mon":[9,17],"tue":[9,17],"wed":[9,17],"thu":[9,17],"fri":[9,17]}'::jsonb,
    -- Welcome message template
    welcome_message TEXT DEFAULT 'Hello! Welcome to our business. How can I help you today?',
    -- Opt-out keywords
    optout_keywords TEXT[] DEFAULT ARRAY['stop','unsubscribe','opt out','cancel','no more'],
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- ============================================================
-- LEADS (Prospects)
-- ============================================================
CREATE TABLE IF NOT EXISTS leads (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    -- Contact info
    phone VARCHAR(30) NOT NULL,
    full_name VARCHAR(255),
    email VARCHAR(255),
    location VARCHAR(255),
    -- Qualification
    product_interest VARCHAR(255),
    qualifying_answers JSONB DEFAULT '{}'::jsonb,
    lead_score INTEGER DEFAULT 0,
    -- Status tracking
    status VARCHAR(30) NOT NULL DEFAULT 'new' CHECK (status IN (
        'new','contacted','info_collected','qualified','requirements_sent',
        'follow_up','interested','application','acquired','not_interested',
        'unqualified','lost','opted_out'
    )),
    -- Source
    source VARCHAR(50) DEFAULT 'whatsapp',
    -- Assignment
    assigned_to UUID REFERENCES users(id) ON DELETE SET NULL,
    -- WhatsApp conversation reference
    whatsapp_chat_id VARCHAR(255),
    -- Timestamps
    first_contact_at TIMESTAMPTZ DEFAULT NOW(),
    last_activity_at TIMESTAMPTZ DEFAULT NOW(),
    requirements_sent_at TIMESTAMPTZ,
    acquired_at TIMESTAMPTZ,
    acquired_by UUID REFERENCES users(id) ON DELETE SET NULL,
    -- Consent
    consent_given BOOLEAN DEFAULT FALSE,
    consent_at TIMESTAMPTZ,
    opted_out BOOLEAN DEFAULT FALSE,
    opted_out_at TIMESTAMPTZ,
    -- Metadata
    tags TEXT[] DEFAULT ARRAY[]::TEXT[],
    notes TEXT,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW(),
    -- Prevent duplicate phone per tenant
    UNIQUE(tenant_id, phone)
);

CREATE INDEX IF NOT EXISTS idx_leads_tenant ON leads(tenant_id);
CREATE INDEX IF NOT EXISTS idx_leads_status ON leads(tenant_id, status);
CREATE INDEX IF NOT EXISTS idx_leads_phone ON leads(phone);
CREATE INDEX IF NOT EXISTS idx_leads_assigned ON leads(assigned_to);
CREATE INDEX IF NOT EXISTS idx_leads_last_activity ON leads(tenant_id, last_activity_at);

-- ============================================================
-- CONVERSATIONS (WhatsApp threads)
-- ============================================================
CREATE TABLE IF NOT EXISTS conversations (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    lead_id UUID NOT NULL REFERENCES leads(id) ON DELETE CASCADE,
    whatsapp_chat_id VARCHAR(255),
    status VARCHAR(20) DEFAULT 'open' CHECK (status IN ('open','closed','pending','bot','human')),
    assigned_to UUID REFERENCES users(id) ON DELETE SET NULL,
    last_message_at TIMESTAMPTZ DEFAULT NOW(),
    unread_count INTEGER DEFAULT 0,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_conversations_tenant ON conversations(tenant_id);
CREATE INDEX IF NOT EXISTS idx_conversations_lead ON conversations(lead_id);

-- ============================================================
-- MESSAGES (Individual messages)
-- ============================================================
CREATE TABLE IF NOT EXISTS messages (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    conversation_id UUID NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
    lead_id UUID REFERENCES leads(id) ON DELETE SET NULL,
    -- Direction
    direction VARCHAR(10) NOT NULL CHECK (direction IN ('inbound','outbound')),
    -- Content
    message_type VARCHAR(20) DEFAULT 'text' CHECK (message_type IN ('text','image','document','audio','video','template','location','contact')),
    content TEXT,
    media_url TEXT,
    media_filename VARCHAR(255),
    media_mime_type VARCHAR(100),
    -- WhatsApp metadata
    whatsapp_message_id VARCHAR(255),
    whatsapp_status VARCHAR(20) DEFAULT 'sent' CHECK (whatsapp_status IN ('pending','sent','delivered','read','failed')),
    -- Sender
    sent_by VARCHAR(20) DEFAULT 'system' CHECK (sent_by IN ('bot','human','system','ai')),
    sent_by_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
    -- Timestamps
    created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_messages_conversation ON messages(conversation_id);
CREATE INDEX IF NOT EXISTS idx_messages_tenant ON messages(tenant_id);
CREATE INDEX IF NOT EXISTS idx_messages_created ON messages(created_at);

-- ============================================================
-- REQUIREMENTS (Documents/requirements per tenant)
-- ============================================================
CREATE TABLE IF NOT EXISTS requirements (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    title VARCHAR(255) NOT NULL,
    description TEXT,
    category VARCHAR(50) DEFAULT 'general' CHECK (category IN ('general','application','document','link','form','brochure')),
    -- Content
    file_url TEXT,
    file_name VARCHAR(255),
    file_size INTEGER,
    file_mime_type VARCHAR(100),
    external_link TEXT,
    -- Conditions (which leads get this)
    applies_to_products TEXT[] DEFAULT ARRAY[]::TEXT[],
    applies_to_statuses TEXT[] DEFAULT ARRAY[]::TEXT[],
    is_active BOOLEAN DEFAULT TRUE,
    sort_order INTEGER DEFAULT 0,
    created_by UUID REFERENCES users(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_requirements_tenant ON requirements(tenant_id);

-- ============================================================
-- LEAD REQUIREMENTS (Tracking sent requirements)
-- ============================================================
CREATE TABLE IF NOT EXISTS lead_requirements (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    lead_id UUID NOT NULL REFERENCES leads(id) ON DELETE CASCADE,
    requirement_id UUID NOT NULL REFERENCES requirements(id) ON DELETE CASCADE,
    sent_via VARCHAR(20) DEFAULT 'whatsapp' CHECK (sent_via IN ('whatsapp','email','both')),
    sent_at TIMESTAMPTZ DEFAULT NOW(),
    completed BOOLEAN DEFAULT FALSE,
    completed_at TIMESTAMPTZ,
    notes TEXT,
    UNIQUE(lead_id, requirement_id)
);

CREATE INDEX IF NOT EXISTS idx_lead_requirements_lead ON lead_requirements(lead_id);
CREATE INDEX IF NOT EXISTS idx_lead_requirements_tenant ON lead_requirements(tenant_id);

-- ============================================================
-- FOLLOW-UPS (Scheduled follow-up messages)
-- ============================================================
CREATE TABLE IF NOT EXISTS follow_ups (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    lead_id UUID NOT NULL REFERENCES leads(id) ON DELETE CASCADE,
    followup_number INTEGER NOT NULL,
    scheduled_at TIMESTAMPTZ NOT NULL,
    status VARCHAR(20) DEFAULT 'pending' CHECK (status IN ('pending','sent','cancelled','failed','skipped')),
    channel VARCHAR(20) DEFAULT 'whatsapp' CHECK (channel IN ('whatsapp','email','both')),
    message_template TEXT,
    sent_at TIMESTAMPTZ,
    error_message TEXT,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_followups_tenant ON follow_ups(tenant_id);
CREATE INDEX IF NOT EXISTS idx_followups_lead ON follow_ups(lead_id);
CREATE INDEX IF NOT EXISTS idx_followups_scheduled ON follow_ups(scheduled_at, status);
CREATE INDEX IF NOT EXISTS idx_followups_status ON follow_ups(status);

-- ============================================================
-- EMAIL LOGS
-- ============================================================
CREATE TABLE IF NOT EXISTS email_logs (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    lead_id UUID REFERENCES leads(id) ON DELETE SET NULL,
    to_email VARCHAR(255) NOT NULL,
    from_email VARCHAR(255) NOT NULL,
    subject VARCHAR(500) NOT NULL,
    body TEXT,
    status VARCHAR(20) DEFAULT 'pending' CHECK (status IN ('pending','sent','delivered','failed','bounced')),
    error_message TEXT,
    message_id VARCHAR(255),
    sent_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_email_logs_tenant ON email_logs(tenant_id);
CREATE INDEX IF NOT EXISTS idx_email_logs_lead ON email_logs(lead_id);

-- ============================================================
-- AUDIT LOGS
-- ============================================================
CREATE TABLE IF NOT EXISTS audit_logs (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    tenant_id UUID REFERENCES tenants(id) ON DELETE CASCADE,
    user_id UUID REFERENCES users(id) ON DELETE SET NULL,
    action VARCHAR(100) NOT NULL,
    entity_type VARCHAR(50),
    entity_id UUID,
    details JSONB DEFAULT '{}'::jsonb,
    ip_address INET,
    user_agent TEXT,
    created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_audit_logs_tenant ON audit_logs(tenant_id);
CREATE INDEX IF NOT EXISTS idx_audit_logs_created ON audit_logs(created_at);

-- ============================================================
-- DOCUMENTS (Uploaded files)
-- ============================================================
CREATE TABLE IF NOT EXISTS documents (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    name VARCHAR(255) NOT NULL,
    file_path TEXT NOT NULL,
    file_url TEXT,
    file_size INTEGER,
    mime_type VARCHAR(100),
    category VARCHAR(50) DEFAULT 'general',
    uploaded_by UUID REFERENCES users(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_documents_tenant ON documents(tenant_id);

-- ============================================================
-- LEAD ACTIVITIES (Activity feed)
-- ============================================================
CREATE TABLE IF NOT EXISTS lead_activities (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    lead_id UUID NOT NULL REFERENCES leads(id) ON DELETE CASCADE,
    activity_type VARCHAR(50) NOT NULL,
    description TEXT NOT NULL,
    metadata JSONB DEFAULT '{}'::jsonb,
    performed_by UUID REFERENCES users(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_lead_activities_lead ON lead_activities(lead_id);
CREATE INDEX IF NOT EXISTS idx_lead_activities_tenant ON lead_activities(tenant_id);
CREATE INDEX IF NOT EXISTS idx_lead_activities_created ON lead_activities(created_at);

-- ============================================================
-- TRIGGER: Update updated_at timestamp
-- ============================================================
CREATE OR REPLACE FUNCTION update_updated_at_column()
RETURNS TRIGGER AS $$
BEGIN
    NEW.updated_at = NOW();
    RETURN NEW;
END;
$$ language 'plpgsql';

DO $$
DECLARE
    t TEXT;
BEGIN
    FOR t IN SELECT unnest(ARRAY['tenants','users','tenant_settings','leads','conversations','requirements','follow_ups','documents'])
    LOOP
        EXECUTE format('DROP TRIGGER IF EXISTS update_%s_updated_at ON %s', t, t);
        EXECUTE format('CREATE TRIGGER update_%s_updated_at BEFORE UPDATE ON %s FOR EACH ROW EXECUTE FUNCTION update_updated_at_column()', t, t);
    END LOOP;
END;
$$;

-- ============================================================
-- UPGRADE: Direct integrations (WhatsApp providers, email presets, SMS)
-- Safe to run more than once.
-- ============================================================
ALTER TABLE tenant_settings ADD COLUMN IF NOT EXISTS whatsapp_provider VARCHAR(30) DEFAULT 'evolution';
ALTER TABLE tenant_settings ADD COLUMN IF NOT EXISTS whatsapp_phone_number_id VARCHAR(50);
ALTER TABLE tenant_settings ADD COLUMN IF NOT EXISTS whatsapp_access_token TEXT; -- encrypted at app layer
ALTER TABLE tenant_settings ADD COLUMN IF NOT EXISTS whatsapp_verify_token VARCHAR(100);
ALTER TABLE tenant_settings ADD COLUMN IF NOT EXISTS email_provider VARCHAR(30) DEFAULT 'smtp';
ALTER TABLE tenant_settings ADD COLUMN IF NOT EXISTS sms_provider VARCHAR(30);
ALTER TABLE tenant_settings ADD COLUMN IF NOT EXISTS sms_api_key TEXT; -- encrypted at app layer
ALTER TABLE tenant_settings ADD COLUMN IF NOT EXISTS sms_api_secret TEXT; -- encrypted at app layer
ALTER TABLE tenant_settings ADD COLUMN IF NOT EXISTS sms_from VARCHAR(30);
ALTER TABLE tenant_settings ADD COLUMN IF NOT EXISTS sms_enabled BOOLEAN DEFAULT FALSE;

-- UPGRADE: Easier one-click connections (QR / OAuth) and connection status.
ALTER TABLE tenant_settings ADD COLUMN IF NOT EXISTS whatsapp_connected_at TIMESTAMPTZ;
ALTER TABLE tenant_settings ADD COLUMN IF NOT EXISTS whatsapp_connected_account VARCHAR(255);
ALTER TABLE tenant_settings ADD COLUMN IF NOT EXISTS email_auth_type VARCHAR(20) DEFAULT 'smtp';
ALTER TABLE tenant_settings ADD COLUMN IF NOT EXISTS email_oauth_refresh_token TEXT; -- encrypted at app layer
ALTER TABLE tenant_settings ADD COLUMN IF NOT EXISTS email_connected_at TIMESTAMPTZ;
ALTER TABLE tenant_settings ADD COLUMN IF NOT EXISTS email_connected_email VARCHAR(255);

-- UPGRADE: Customizable AI assistant (Botpress-style per-business configuration).
ALTER TABLE tenant_settings ADD COLUMN IF NOT EXISTS bot_assistant_name VARCHAR(100);
ALTER TABLE tenant_settings ADD COLUMN IF NOT EXISTS bot_tone VARCHAR(30) DEFAULT 'friendly';
ALTER TABLE tenant_settings ADD COLUMN IF NOT EXISTS bot_language VARCHAR(60) DEFAULT 'auto';
ALTER TABLE tenant_settings ADD COLUMN IF NOT EXISTS bot_about TEXT;
ALTER TABLE tenant_settings ADD COLUMN IF NOT EXISTS bot_services TEXT;
ALTER TABLE tenant_settings ADD COLUMN IF NOT EXISTS bot_mode VARCHAR(20) DEFAULT 'guided';
ALTER TABLE tenant_settings ADD COLUMN IF NOT EXISTS bot_extract_enabled BOOLEAN DEFAULT TRUE;
ALTER TABLE tenant_settings ADD COLUMN IF NOT EXISTS bot_voice_replies BOOLEAN DEFAULT FALSE;
ALTER TABLE tenant_settings ADD COLUMN IF NOT EXISTS whatsapp_waba_id VARCHAR(50);
ALTER TABLE tenant_settings ADD COLUMN IF NOT EXISTS whatsapp_register_pin TEXT; -- encrypted at app layer
ALTER TABLE tenant_settings ADD COLUMN IF NOT EXISTS bot_handoff_keywords TEXT[] DEFAULT ARRAY[]::TEXT[];
ALTER TABLE tenant_settings ADD COLUMN IF NOT EXISTS bot_rules JSONB DEFAULT '[]'::jsonb;
ALTER TABLE tenant_settings ADD COLUMN IF NOT EXISTS bot_collect_fields JSONB;
ALTER TABLE leads ADD COLUMN IF NOT EXISTS custom_data JSONB DEFAULT '{}'::jsonb;

-- UPGRADE: Per-workspace AI usage metering (platform free-tier protection).
CREATE TABLE IF NOT EXISTS ai_usage_daily (
    tenant_id UUID REFERENCES tenants(id) ON DELETE CASCADE,
    day DATE NOT NULL,
    requests INTEGER DEFAULT 0,
    input_tokens BIGINT DEFAULT 0,
    output_tokens BIGINT DEFAULT 0,
    updated_at TIMESTAMPTZ DEFAULT NOW(),
    PRIMARY KEY (tenant_id, day)
);

-- Platform-wide UI-managed settings (e.g. Meta OAuth app credentials set by the super admin).
CREATE TABLE IF NOT EXISTS platform_config (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL DEFAULT '',
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Tenant knowledge base: approved facts the assistant may use (FAQs, policies, pricing notes).
CREATE TABLE IF NOT EXISTS knowledge_items (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    tenant_id UUID REFERENCES tenants(id) ON DELETE CASCADE,
    title VARCHAR(150) NOT NULL,
    category VARCHAR(50),
    content TEXT NOT NULL,
    is_active BOOLEAN DEFAULT TRUE,
    sort_order INTEGER DEFAULT 0,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_knowledge_tenant ON knowledge_items(tenant_id, sort_order, created_at);

-- UPGRADE: Halo Halo premium platform (agents, subscriptions, password recovery, knowledge files).
ALTER TABLE tenants ADD COLUMN IF NOT EXISTS plan VARCHAR(20) DEFAULT 'free';
ALTER TABLE tenants ADD COLUMN IF NOT EXISTS plan_status VARCHAR(20) DEFAULT 'none';
ALTER TABLE tenants ADD COLUMN IF NOT EXISTS trial_ends_at TIMESTAMPTZ;
ALTER TABLE tenants ADD COLUMN IF NOT EXISTS current_period_end TIMESTAMPTZ;
ALTER TABLE tenants ADD COLUMN IF NOT EXISTS stripe_customer_id VARCHAR(255);
ALTER TABLE tenants ADD COLUMN IF NOT EXISTS stripe_subscription_id VARCHAR(255);
ALTER TABLE tenants ADD COLUMN IF NOT EXISTS cancel_at_period_end BOOLEAN NOT NULL DEFAULT FALSE;

ALTER TABLE users ADD COLUMN IF NOT EXISTS reset_token_hash TEXT;
ALTER TABLE users ADD COLUMN IF NOT EXISTS reset_expires_at TIMESTAMPTZ;
ALTER TABLE users ADD COLUMN IF NOT EXISTS auth_provider VARCHAR(20) DEFAULT 'password';

ALTER TABLE knowledge_items ADD COLUMN IF NOT EXISTS kind VARCHAR(20) DEFAULT 'text';
ALTER TABLE knowledge_items ADD COLUMN IF NOT EXISTS file_id UUID;
ALTER TABLE knowledge_items ADD COLUMN IF NOT EXISTS file_name VARCHAR(255);
ALTER TABLE knowledge_items ADD COLUMN IF NOT EXISTS mime_type VARCHAR(150);

-- AI agents: named assistant configurations (Botpress-style). One active per tenant;
-- activating an agent copies its config into tenant_settings used by the bot engine.
CREATE TABLE IF NOT EXISTS bot_agents (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    tenant_id UUID REFERENCES tenants(id) ON DELETE CASCADE,
    name VARCHAR(100) NOT NULL,
    role VARCHAR(40) DEFAULT 'sales',
    is_active BOOLEAN DEFAULT FALSE,
    config JSONB DEFAULT '{}'::jsonb,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_bot_agents_tenant ON bot_agents(tenant_id, created_at);
CREATE UNIQUE INDEX IF NOT EXISTS idx_bot_agents_one_active
    ON bot_agents(tenant_id) WHERE is_active;

-- Team invitation links: an admin generates a link; the invitee sets their own password.
CREATE TABLE IF NOT EXISTS team_invitations (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    tenant_id UUID REFERENCES tenants(id) ON DELETE CASCADE,
    email VARCHAR(255) NOT NULL,
    role VARCHAR(30) NOT NULL DEFAULT 'sales_rep',
    token_hash TEXT NOT NULL UNIQUE,
    expires_at TIMESTAMPTZ NOT NULL,
    accepted_at TIMESTAMPTZ,
    accepted_by UUID REFERENCES users(id) ON DELETE SET NULL,
    created_by UUID REFERENCES users(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_team_invitations_tenant ON team_invitations(tenant_id, created_at DESC);

-- UPGRADE: Public-launch packaging (email verification).
ALTER TABLE users ADD COLUMN IF NOT EXISTS email_verified_at TIMESTAMPTZ DEFAULT NOW();
CREATE TABLE IF NOT EXISTS email_verifications (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    user_id UUID REFERENCES users(id) ON DELETE CASCADE,
    token_hash TEXT NOT NULL UNIQUE,
    expires_at TIMESTAMPTZ NOT NULL,
    created_at TIMESTAMPTZ DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_email_verifications_user ON email_verifications(user_id);

-- Allow SMS as a follow-up channel
ALTER TABLE follow_ups DROP CONSTRAINT IF EXISTS follow_ups_channel_check;
ALTER TABLE follow_ups ADD CONSTRAINT follow_ups_channel_check CHECK (channel IN ('whatsapp','email','sms','both'));

-- ============================================================
-- FILE BLOBS: uploaded files live in the database.
-- This works on hosts without a disk (serverless) and keeps files with the data.
-- ============================================================
CREATE TABLE IF NOT EXISTS file_blobs (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    tenant_id UUID REFERENCES tenants(id) ON DELETE CASCADE,
    name VARCHAR(255),
    mime_type VARCHAR(150),
    file_size INTEGER,
    data BYTEA NOT NULL,
    created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_file_blobs_tenant ON file_blobs(tenant_id);

-- ============================================================
-- UPGRADE: Reliable follow-up processing, message idempotency
-- Safe to run more than once.
-- ============================================================

-- Follow-ups can be claimed by a worker ("processing") with a lock that expires
-- if the process dies, and retried a few times before being marked failed.
ALTER TABLE follow_ups ADD COLUMN IF NOT EXISTS locked_until TIMESTAMPTZ;
ALTER TABLE follow_ups ADD COLUMN IF NOT EXISTS attempts INTEGER DEFAULT 0;
ALTER TABLE follow_ups DROP CONSTRAINT IF EXISTS follow_ups_status_check;
ALTER TABLE follow_ups ADD CONSTRAINT follow_ups_status_check
  CHECK (status IN ('pending','processing','sent','cancelled','failed','skipped'));

-- Keep index for finding due work quickly.
CREATE INDEX IF NOT EXISTS idx_followups_due ON follow_ups(status, scheduled_at);

-- Follow-up defaults now include channel and template fields and at most three steps.
ALTER TABLE tenant_settings ALTER COLUMN followup_rules SET DEFAULT
  '{"first_hours":24,"second_days":3,"third_days":7,"max_followups":3,"stop_on_reply":true,"channel":"whatsapp","whatsapp_template_name":""}'::jsonb;

-- Speed up duplicate webhook detection and delivery status updates.
CREATE INDEX IF NOT EXISTS idx_messages_wa_id ON messages(tenant_id, whatsapp_message_id);
CREATE INDEX IF NOT EXISTS idx_messages_lead_created ON messages(tenant_id, lead_id, created_at DESC);
