# EXISTING ARCHITECTURE — how Halo Halo works today

**Phase 0, Step 2.** Read this before changing anything. Every claim below is traceable to a file in the repo.

---

## 1. Runtime topology

```
                     ┌─────────────────────────────┐
  WhatsApp user ────▶│  Channel (one of three)     │
                     │  1. Baileys gateway (own)   │
                     │  2. Evolution API (own/VPS) │
                     │  3. Meta Cloud API (official)│
                     └──────────────┬──────────────┘
                                    │ POST /api/webhooks/whatsapp/:tenantId?token=…
                                    ▼
                     ┌─────────────────────────────┐
  Browser SPA ──────▶│  Vercel serverless function │
  (React 19, Vite)   │  api/index.ts → backend/src │
                     └──────┬───────────────┬──────┘
                            │               │
                   ┌────────▼──────┐  ┌─────▼─────────┐
                   │ PostgreSQL    │  │ Redis (opt.)  │
                   │ (Neon)        │  │ BullMQ        │
                   └───────────────┘  └───────────────┘
                            │
                   ┌────────▼──────────────────────────────┐
                   │ External: Groq / OpenRouter / Gemini / │
                   │ OpenAI / Ollama / Dify, Stripe, SMTP   │
                   └───────────────────────────────────────┘
```

There is **one** deployable unit: the Express app. `api/index.ts` is the Vercel entry; `backend/src/index.ts` is the long-running entry used on a VPS (`npm start`), where the BullMQ worker and `setInterval` follow-up timer actually run.

---

## 2. Request lifecycle

1. **CORS** — allow-list built from `FRONTEND_URL` + `BASE_URL` (`app.ts`). No wildcard.
2. **Helmet**, `trust proxy 1`, `x-powered-by` disabled.
3. **Body parsing** — JSON with a raw-body capture for webhook signature verification.
4. **Rate limits** — global `/api/` 600/15 min; auth 20/15 min; webhooks 300/min.
5. **Public routes** — `/health`, `/api/cron/followups` (Bearer `CRON_SECRET`), `/api/files/*` (signed URL), `/api/webhooks/*`, `/api/auth/*`, `/api/subscription/webhook`.
6. **Authenticated routes** — `authenticate` → `tenantScope` → `requireTenant` → handler.

### Auth chain (`middleware/auth.ts`)

- `authenticate`: verifies JWT, then **re-reads the user row** so role/tenant/deactivation changes apply immediately instead of trusting stale token claims.
- `tenantScope`: sets `req.tenantId = req.user.tenantId`; `super_admin` may override with `?tenant_id=`.
- `requireRole(...)`: `super_admin` bypasses, others must match.
- `requireActiveSubscription`: blocks plan-gated writes when a trial expired or a subscription lapsed. Legacy tenants with `plan_status = 'none'` are never blocked.

### Tenancy model

Application-enforced. Every tenant-owned table carries `tenant_id`; every query filters on it. **There is no database-level enforcement** (no RLS, no per-tenant DB role). This is the single most important structural weakness and the first thing the roadmap fixes.

---

## 3. Data model map

```
tenants ──┬── users ──────────── team_invitations
          ├── tenant_settings    (one row: brand, bot config, channel credentials)
          ├── leads ──┬── lead_activities
          │           ├── lead_requirements ── requirements
          │           ├── conversations ── messages
          │           └── follow_ups
          ├── documents
          ├── knowledge_items ── file_blobs
          ├── bot_agents
          ├── ai_usage_daily
          ├── email_logs
          └── audit_logs

platform_config  (global: Meta app creds, Evolution URL/key — encrypted)
```

Notes:
- `tenant_settings` is a wide table: brand fields, `bot_*` config, AI provider/key/model, WhatsApp credentials (`whatsapp_*`), email credentials (`smtp_*`, `email_oauth_*`). **Secrets in it are AES-256-GCM encrypted at the app layer** (`routes/settings.ts`, `routes/integrations.ts`) and decrypted on read by `services/tenant-settings.ts`.
- `bot_agents.config JSONB` stores a snapshot of bot settings; `activate` copies it into `tenant_settings`.
- `file_blobs` stores raw bytes; `/api/files/:id` serves them with an HMAC signature (`exp` + `sig`, 30-day TTL, timing-safe compare).

---

## 4. AI pipeline (current)

```
webhook → services/whatsapp.ts (dedupe, isDirect gate, store message)
        → getAIResponse({ tenantId, lead, conversationId, userMessage, settings })
            ├─ aiProviderChain(settings)          # tenant key → alt models → platform free → local Ollama
            ├─ buildLeadContext()                 # tenant, requirements, knowledge (≤9k chars), 20 messages
            ├─ per-candidate try (8 s / 20 s timeout, 25 s total budget)
            ├─ circuit breaker (3 fails → 60 s skip)
            └─ recordAiUsage(tenant, tokens)
        → cleanAssistantReply()                   # strip markdown/tables, cap 3,900 chars
        → send via channel adapter → store outbound message
```

Key properties:
- **Same context and history for every fallback candidate**, so a provider switch never loses the thread.
- **Platform-funded calls are capped** at `AI_PLATFORM_DAILY_REQUESTS` (default 1000/workspace/day). Tenant-owned keys and local endpoints are never capped.
- `extractLeadFields()` does a second, cheap JSON-extraction call to pull name/email/location/interest out of one message, with one retry.
- **No tool calling, no function schemas, no action execution.** The model only returns text.

---

## 5. Channel adapters

| Adapter | File | Auth | Notes |
|---|---|---|---|
| Baileys gateway | `tools/baileys-gateway/server.mjs` + `services/whatsapp-client.ts` | instance key in `.gateway-key` | Unofficial WhatsApp Web. QR or pairing code. Direct chats only. Session restored on boot. Self-announces its tunnel URL to `/api/integrations/whatsapp/gateway/announce`. |
| Evolution API | `services/whatsapp-client.ts` | `apikey` header | Self-hosted. Platform URL in `platform_config` takes precedence over a tenant-saved URL. |
| Meta Cloud API | `services/whatsapp.ts` | Bearer token + webhook secret | Official, sellable path. Embedded Signup OAuth + manual WABA setup both present. |

Inbound handling: verify token/signature → dedupe on `whatsapp_message_id` (unique index) → ignore groups/channels/broadcasts → upsert lead → store message → generate reply → send → store reply.

---

## 6. Frontend structure

```
src/
  App.tsx                  route table, ProtectedRoute
  components/Layout.tsx    sidebar nav (12 items), top bar, agents dropdown
  context/AuthContext.tsx  session, user, login/logout
  api/client.ts            axios instance, token header, error shaping
  pages/                   23 pages (dashboard, leads, conversations, assistant,
                           knowledge, requirements, documents, followups, team,
                           subscription, settings, audit, auth, legal)
  services/firebaseAuth.ts Google sign-in
```

Nav today: Dashboard, Leads, Conversations, AI Assistant, Knowledge Base, Requirements, Documents, Follow-ups, Team, Subscription, Settings, Audit Logs.

There is **no Studio surface** yet — no AI Employee Studio, Automation Studio, Model Centre, Integration Marketplace, Knowledge Centre (as a studio), or Command & Health Centre. `Assistant.tsx` is the closest thing and is a single-agent config form.

---

## 7. Extension points for the new platform

These are the seams to build on, chosen because they already exist:

| New capability | Build it here | Why |
|---|---|---|
| Agent runtime + tools | `services/ai.ts` → new `services/agents/` | the reply loop already has tenant, lead, settings, history |
| Tool permissions | new `agent_tools` table + `middleware/auth.ts` role model | roles already exist (`super_admin`, `admin`, `sales_manager`, `sales_rep`) |
| Model router + cost | `config/ai-providers.ts` + `ai_usage_daily` | chain and metering already exist; add cost columns |
| Retrieval | `knowledge_items` + new `knowledge_chunks` (pgvector) | extraction already produces text |
| Workflow engine | `services/followup.ts` → new `services/workflows/` | BullMQ + DB-claim pattern already proven |
| Marketplace | `routes/integrations.ts` + `components/IntegrationSetup.tsx` | in-place config UI already exists |
| Command centre | new page + `ai_usage_daily`, `follow_ups`, `audit_logs` | data is already recorded |
| Always-on workers | `backend/src/index.ts` on a VPS/Fly host | the long-running entry already starts the worker |

---

## 8. Deployment contract (do not break)

- Deploy **from the repo root only**: `vercel deploy --prod --yes --archive=tgz`. Never from `frontend/`.
- Build: `npm --prefix frontend run build`; output `frontend/dist`.
- Rewrites in `vercel.json` for `/__/auth/*` and `/__/firebase/*` are load-bearing for Google sign-in. Do not remove.
- Env vars are the switchboard: absent key ⇒ feature shows "awaiting configuration" instead of failing.
- `JWT_SECRET` and `ENCRYPTION_KEY` are **required in production** — `config.ts` throws at boot if missing. Changing `ENCRYPTION_KEY` makes every stored credential unreadable.
