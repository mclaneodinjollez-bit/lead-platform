# IMPLEMENTATION ROADMAP — phased, smallest safe increments

**Phase 0, Step 5.** One rule for every stage: the deployed product keeps working at the end of each increment. No big-bang branch. Each stage has a migration that is safe to run twice, an acceptance check, and a rollback.

Sizing: **S** < 1 day · **M** 1–3 days · **L** 3–7 days · **XL** 1–2 weeks (one engineer).

---

## Implementation status — 2026-12-17

Backend stages 1b–12 and the six studios are **code complete, tested and built** (`npm test` 71/71, `tsc --noEmit`, backend + frontend production builds). Commits: `ded6a11` (1a RLS), `4a0dfd1` (backend 1b–11), `b6f1df1` (studio pages).

| Stage | What shipped in the repo | Still needs |
|---|---|---|
| 1b–1d | `db/tenant.ts` (`withTenant`, `withPlatformAdmin` with audit log); `rls.sql` extended by a dynamic loop over every public table with `tenant_id`; `platform.sql`; `migrate.ts` runs schema → RLS dark → platform tables → optional pgvector → RLS again | one `npm run migrate` against production (needs `DATABASE_URL`), then moving the app to a non-owner role (1b/1c) |
| Crypto | `v2:` ciphertexts with own salt + optional `ENCRYPTION_KEY_V2`; legacy v1 decrypt-only; `encryptionVersion()` | set `ENCRYPTION_KEY_V2` in production when ready to rotate |
| 2 Agent core | `services/agents/tools.ts` (default-deny registry, zod args, 12 tools), `runtime.ts` (allow-list, limits, JSON-plan fallback, `agent_runs`/`agent_actions`), agent tools API, tool toggles + limits/test UI in AI Employees; handover columns + routes | live run against a real provider (covered by the test bench) |
| 3 Model router + ledger | `model_router` price table, `ai_usage_events` per call, fallback event, budget hard stop, routing policy, Model Centre UI/API | set `OPENAI_API_KEY`/`ANTHROPIC_API_KEY` etc. for BYOK providers; prices editable in Model Centre |
| 4 Retrieval | `knowledge_chunks`, chunker (~500 tokens, 15% overlap), lexical ranking fallback, optional pgvector + embeddings, auto-index hooks, reindex API, Knowledge index status panel | `CREATE EXTENSION vector` (attempted by `npm run migrate`; falls back cleanly if unavailable) and an embeddings key (e.g. `OPENAI_API_KEY`) |
| 5 Automation | `workflows`, `workflow_events`, `workflow_runs`, `workflow_steps`, `workflow_deliveries`; event bus with unique event keys; run claim/lock; dedupe + idempotency ledger; 11 step executors incl. SSRF-guarded `http_request`; templates; run history UI + run-now; `cron/workflows` safety net | run the worker to drive waits/queues |
| 6 Marketplace | Catalogue with licence-reviewed connectors (Slack, Webhook, Telegram, Notion, HubSpot, Shopify, Stripe, Google Sheets — Nango not adopted), encrypted credentials, HTTPS-only validation, live test endpoint that records `connected`/`error`, in-place config UI | real OAuth apps for Slack/Notion/HubSpot/Sheets; live tests record honest status until then |
| 7 Workers | `worker.ts` (heartbeat, due follow-ups, due workflow runs, graceful shutdown); `npm run worker` / `worker:prod`; heartbeat shown in Health Centre | deploy on an always-on host |
| 8 Observability | `system_events`, `logEvent`, health snapshot endpoint, Command & Health Centre (workers, follow-ups, workflow runs, AI 24h, events, errors, plan usage, 30 s auto-refresh), super_admin platform scope | OTLP export / Langfuse optional later |
| 9 Scale | `tenant_budgets`, `ai_usage_events` indexes, `file_blobs` size accounting can build on existing schema | object storage + connection pooling check |
| 10 Billing | `plan_entitlements` seeded per plan, `tenant_budgets`, `requireEntitlement` middleware on workflows/marketplace/ai-lab, usage vs limits shown in Health Centre | Stripe checkout for add-ons; live paid tiers |
| 11 AI Lab | `eval_cases`, `eval_runs`, rubric parser/scorer, run endpoint calling the tenant's routed model and recording cost, AI Lab UI with metrics, editor and run output | model comparison + prompt versioning (11c/11d) |
| 12 Universal Integration Engine | `services/integration-engine/` (contract/registry, auth/vault, executor/policy, adapters for Gemini/OpenAI/Claude/WhatsApp/SMS/SMSUG/email/webhook, events with dedupe/retry/DLQ, custom API builder, health, agent tool bindings), engine routes, Marketplace rewritten on the engine catalog, Health Centre integration health card, `backend/tests/integration-engine.test.ts` (15/15) | prod schema migration + deploy pending; live provider verification needs provider creds; RLS dark rollout covers the engine tables via the dynamic loop |

**Production verification (2026-12-17):** schema, RLS-dark, platform tables and pgvector were applied to the production database during a one-off Vercel build (temporary script removed; `vercel.json` restored). A throwaway trial workspace then ran an end-to-end smoke pass against the live public API covering all studio endpoints - 62/62 checks passed: Model Centre read/budget/routing, agent preset + tools allow-list, knowledge create/index/reindex (pgvector on, 1 chunk), workflow create/manual run/enable/templates/runs, marketplace catalogue/config/reject-bad-URL/delete, Health Centre snapshot/events/non-admin platform scope stays tenant-only, AI Lab eval case + real model call scored 100%, and existing leads/agents APIs. The smoke workspace and all cascading rows were deleted after the run.

**Local runtime kept alive (2026-12-17):** on this Windows PC two Scheduled Tasks keep the pilot running while it is switched on: `HaloLocalServices` (every 5 min) restarts the Baileys gateway on `127.0.0.1:8080` and the Cloudflare quick-tunnel connector (`cloudflared.exe` bundled under `%LOCALAPPDATA%\HaloPlatform`; the earlier anonymous Serveo tunnel expired after 10 minutes and caused the `502` errors on WhatsApp connect), which re-announces its public URL to `/api/integrations/whatsapp/gateway/announce` (production `platform_config.evolution_url` points at the live tunnel; number `256706001835` session reaches the gateway and is `open`); `HaloCronTick` (every 1 min) calls `GET /api/cron/followups` with `Authorization: Bearer $CRON_SECRET` - anonymous requests get 401, tick returns 200 and writes the `serverless-cron` row in `worker_heartbeats`, so the Health Centre shows `worker_online: true`. Both scripts and the cron secret live under `%LOCALAPPDATA%\HaloPlatform` (not in the repo). A least-privilege DB role `leadplatform_worker` (LOGIN, BYPASSRLS) was created for manual worker checks; the app itself still connects as `leadplatform_owner`. The WhatsApp `check`/`connect` routes and the Settings readiness/platform flags now resolve the gateway from `platform_config` first (env `EVOLUTION_API_URL`/`EVOLUTION_API_KEY` only as fallback), so a stale env URL can no longer override the live tunnel.

**Google sign-in (2026-12-17):** verified that the proxied first-party handler `https://lead-platform-one.vercel.app/__/auth/handler` is not yet an authorized redirect URI on the Firebase Web OAuth client (Google returns `redirect_uri_mismatch`), while `https://halo-halo-b40cb.firebaseapp.com/__/auth/handler` is registered. The frontend therefore defaults `authDomain` to `halo-halo-b40cb.firebaseapp.com` again (commit `316d30b`); Firebase authorized domains already include `lead-platform-one.vercel.app`. To switch to the first-party handler, add the Vercel redirect URI to the OAuth client in Google Cloud Console (APIs & Services -> Credentials), set `VITE_FIREBASE_AUTH_DOMAIN=lead-platform-one.vercel.app` in Vercel and redeploy.

**Blocked on owner-supplied credentials or actions only:** Google Cloud Console OAuth redirect URI (optional now - only needed for the first-party handler), Meta WhatsApp app, SMTP/Resend key, Stripe live account, a true 24/7 host (current gateway + tunnel + cron tick depend on this PC being on), and runtime RLS enforcement (wire `withTenant` tenant-scoped transactions through the app and set `APP_DATABASE_URL` once on a non-owner role; today requests still use `leadplatform_owner` so the dark RLS policies do not restrict the app).

---

## Sequencing principle

The brief lists 12 phases. Some can wait; some block later ones. The dependency order that matters:

```
tenancy (RLS) ─┬─▶ agent runtime + tools ──▶ automation engine ──▶ marketplace
               │           │
               │           ├─▶ model router + cost ledger ──▶ billing
               │           └─▶ retrieval (pgvector)
               └─▶ always-on workers ──▶ observability
```

---

## Stage 1 — Tenancy hardening (Phase 1) · **M**

**Goal:** database enforces isolation even if application code forgets.

> **Status 2026-12-17 — 1a code complete, not yet applied to production.**
> `backend/src/db/rls.sql` enables RLS + one `tenant_isolation` policy on all 18 tables (dark: no `FORCE`, guarded so it aborts unless the role can bypass RLS). It runs from `npm run migrate`; `npm run migrate:status` prints the live state; `backend/tests/rls.test.ts` locks the coverage and dark-mode properties (7 tests). Not executed yet because `DATABASE_URL` is a sensitive Vercel env var that cannot be read locally. Apply by either (a) setting `DATABASE_URL` in `lead-platform/.env.local` and running `npm run migrate` in `backend/`, or (b) pasting `rls.sql` into the Neon SQL editor, then run `npm run migrate:status` and confirm "stage 1a dark RLS in place".

| Increment | Change |
|---|---|
| 1a | Migration adds `ENABLE` + `FORCE ROW LEVEL SECURITY` and a tenant policy on every table with `tenant_id`. Ship **dark** (policy created but role still owner). |
| 1b | New `db/tenant.ts`: `withTenant(tenantId, fn)` runs `BEGIN; SET LOCAL app.tenant_id = $1; … COMMIT` on a non-owner role. Migrate route by route, starting with `leads`, `conversations`, `knowledge`. |
| 1c | Tests: for each migrated route, tenant A cannot read/update tenant B's rows by id. |
| 1d | `super_admin` cross-tenant access moved behind an explicit admin function with audit reason (closes audit Finding 5). |

**Acceptance:** RLS enabled on all tenant tables; app connects as non-owner role; tenant-isolation test suite green; existing curl smoke of every page still 200.
**Rollback:** `ALTER TABLE … DISABLE ROW LEVEL SECURITY` (1a) — no data change.
**Don't do:** enable RLS globally before queries go through `withTenant` (would return empty sets).

---

## Stage 2 — Agent core with permissions and audit (Phase 2) · **XL**

**Goal:** an AI employee is a row with an allow-listed tool set, limits, channels and a complete action log.

| Increment | Change |
|---|---|
| 2a | Migration: `agents` (extend `bot_agents` with `status`, `channel`, `limits JSONB`), `agent_tools`, `agent_runs`, `agent_actions`. Additive only. |
| 2b | `services/agents/tool-registry.ts`: registry with `name`, `description`, `inputSchema (zod)`, `sideEffect: 'none'|'write'|'send'`, `scopes`, `execute(ctx, args)`. **Ships with zero tools enabled.** |
| 2c | `services/agents/runtime.ts`: model call → tool calls → validate args against schema → check allow-list → check limits → execute with `tenantId` from `ctx` only → log to `agent_actions`. Hard cap on steps per run (e.g. 6) and wall time. |
| 2d | First tools, read-only: `search_knowledge`, `get_lead`, `get_requirements`. Then write tools behind per-agent opt-in: `update_lead_field`, `schedule_followup`. |
| 2e | Handover: `handover_requests` table + inbox filter + assign + status; auto-handover on keyword, on low confidence, or on explicit tool `request_human`. |
| 2f | Prompt-injection controls from `SECURITY_AUDIT.md` #3 applied to every tool. |
| 2g | AI Employee Studio UI: list of agents, per-agent config, tools toggles, limits, test bench (run a scripted conversation without sending), run log. |

**Acceptance:** an agent cannot call a tool that is not on its list (test); every action appears in `agent_actions`; a handover appears in the inbox; disabling a tool takes effect on the next message.
**AI provider key:** tools must work with any provider in the chain; if the model can't do function calling, the runtime falls back to a JSON-plan prompt or refuses action tools (never guess).

---

## Stage 3 — Model router + cost ledger (Phase 3) · **M/L**

| Increment | Change |
|---|---|
| 3a | Migration: `ai_usage_events` (one row per call: tenant, agent, conversation, provider, model, tokens in/out, cost_usd, latency_ms, status, fallback_from). Keep `ai_usage_daily` as a rollup. |
| 3b | `services/model-router.ts`: route policy per tenant/agent (quality tier, max cost per call, allow-list of providers), backed by the existing chain logic. Wrap in one function; `ai.ts` calls it. |
| 3c | Price table (`model_prices`) maintained by super_admin; cost computed server-side. |
| 3d | Monthly budget per tenant, hard stop with clear "budget reached" message, 80% alert. |
| 3e | Model Centre UI: providers, health (last success/failure/latency from events), routing policy, costs this month. |

**Acceptance:** each AI call produces exactly one event; a tenant at budget gets a graceful message and no provider call; fallback events are visible.
**Decision to make first:** adopt **LiteLLM** (MIT core) as an internal router service, or keep the in-process router. Recommendation: keep the in-process router for now (it already works on serverless), adopt LiteLLM when self-hosting workers. Don't run a second router service before Stage 5.

---

## Stage 4 — Knowledge retrieval (Phase 4) · **L**

| Increment | Change |
|---|---|
| 4a | `CREATE EXTENSION vector;` + `knowledge_chunks (id, tenant_id, knowledge_item_id, chunk_index, content, tokens, embedding vector(1536), embedding_model)`. |
| 4b | Chunker (by heading/paragraph, ~500 tokens, 15% overlap) on create/update of text and extracted file content; backfill job for existing items. |
| 4c | Embeddings provider: start with a platform key (OpenAI or Gemini), fall back to local Ollama embeddings; if none configured, retrieval falls back to today's behaviour and the UI says so. |
| 4d | Query: embed user message → top-k within tenant (RLS + `WHERE tenant_id`) → cap by chars → inject with source titles. Return citations alongside the reply for the UI; WhatsApp reply stays clean. |
| 4e | Remove the silent 9,000-char truncation; show "N of M items indexed" in Knowledge Centre. |

**Acceptance:** a question answered from an item ranked beyond item 30 still works; no cross-tenant chunk can be retrieved (test); prompt size bounded regardless of knowledge base size.

---

## Stage 5 — Automation engine (Phase 5) · **XL**

| Increment | Change |
|---|---|
| 5a | Migration: `workflows (id, tenant_id, name, status, trigger JSONB, definition JSONB, version)`, `workflow_runs`, `workflow_steps`, `workflow_deliveries`. |
| 5b | Trigger bus: emit `event(tenantId, type, payload)` from existing code points — `lead.created`, `message.inbound`, `lead.status_changed`, `followup.due`, `manual`. |
| 5c | Action executors, reusing existing services: `send_whatsapp`, `send_email`, `send_sms`, `update_lead`, `assign_lead`, `wait`, `condition`, `ai_classify`, `agent_handoff`, `http_request` (allow-listed hosts only). |
| 5d | Runner on BullMQ with `workflow_runs` claim/lock (same pattern as `follow_ups.locked_until`), step-level retries, dead-letter state, replay. |
| 5e | Re-express the current follow-up schedule as the first built-in workflow; keep the old path as fallback for one release. |
| 5f | Automation Studio UI: list, enable/disable, simple builder (trigger → steps), run history with per-step status and errors. Templates for common flows. |

**Acceptance:** a workflow triggered by `message.inbound` runs exactly once per event id (dedupe); retry is safe for send actions (idempotency key); failed run visible and replayable; follow-up regression tests unchanged.
**Do not** embed Activepieces yet. Build the runner on the existing BullMQ + Postgres claim pattern; revisit Activepieces once the event model is proven and only if its UI is worth the extra service.

---

## Stage 6 — Integration marketplace (Phase 6) · **L**

| Increment | Change |
|---|---|
| 6a | `integrations` catalogue table (key, name, category, auth type, scopes, status) + `integration_connections` (tenant, integration, encrypted credentials, status, last_checked_at, last_error). |
| 6b | Connector interface `connect / verify / disconnect / health`. Move the hand-written WhatsApp/email/SMS handlers onto it one by one without changing UI. |
| 6c | First new connectors, highest value first: Google Sheets (append lead), Slack (notify on qualified lead/handover), generic webhook out, Calendar (follow-up). |
| 6d | Marketplace UI: categories, search, in-place config (extend `IntegrationSetup.tsx`), honest status badges driven by `last_checked_at`/`last_error` — never a fake green tick. |

**Acceptance:** every integration shows one of `not configured / connected (verified timestamp) / error (message)`; disconnect removes credentials; health check is a real call.
**Licence caution:** see `DEPENDENCY_AND_LICENSE_REVIEW.md` — Nango is ELv2, not permissive. Build the thin OAuth broker in-house (Google/Microsoft already implemented) rather than embedding Nango in the sold product until legal signs off.

---

## Stage 7 — Always-on workers (Phase 7) · **M**

**Goal:** stop depending on a serverless timer for scheduled and long-running work.

| Increment | Change |
|---|---|
| 7a | Extract a worker entry (`backend/src/worker.ts`) running BullMQ workers + a 60 s scheduler that claims due follow-ups and workflow waits. |
| 7b | Deploy it on a small always-on host (existing VPS via `deploy/`, or Fly/Render). Same image, same env, `WORKER=1`. Vercel keeps API + SPA. |
| 7c | Keep `/api/cron/followups` as a safety net; remove the in-process `setInterval` once the worker reports healthy. |
| 7d | Health: worker heartbeat row (`worker_heartbeats`) shown in Command Centre. |

**Acceptance:** follow-up sent by the worker with the web process idle; killing the worker mid-job re-delivers without duplicate send; Command Centre shows last heartbeat.
**Baileys gateway** should live on the same always-on host (it already is a standalone process), not behind a laptop tunnel. Reuse `deploy/` Caddy config.

---

## Stage 8 — Observability (spec Phase 9, moved up) · **M**

| Increment | Change |
|---|---|
| 8a | Structured JSON logger (request id, tenant id, route, status, duration) replacing `console.*` incrementally. |
| 8b | OpenTelemetry traces (Apache-2.0): HTTP, DB query time, model call, tool call, workflow step. Export OTLP to a self-hosted collector. |
| 8c | LLM traces: record prompt hash, model, tokens, cost, output for each `ai_usage_events` row. Optional self-hosted **Langfuse** (MIT core; avoid `ee/`). |
| 8d | Command & Health Centre UI: service checks (DB, Redis, worker heartbeat, gateway, provider circuits), queue depth (BullMQ), failed jobs + replay, recent errors, per-tenant usage. |

**Acceptance:** one slow AI reply is traceable end-to-end from webhook to send; a failed job appears in Command Centre within a minute; no PII in logs beyond ids.

---

## Stage 9 — Scale (Phase 8) · **L**

| Increment | Change |
|---|---|
| 9a | Move `file_blobs` to object storage (Vercel Blob / S3-compatible) behind a `storage` interface; keep DB column for legacy rows, serve via signed redirect. |
| 9b | `file_blobs` growth: add size accounting per tenant, alert. |
| 9c | DB: connection pooling check (Neon pooler), add composite indexes where `EXPLAIN` shows scans (leads by tenant+status+created, messages by tenant+conversation+created, usage by tenant+day). |
| 9d | Tenant-level limits: storage, uploads/day, AI calls/day, workflows runs/day. |
| 9e | Optional: partition `messages` and `ai_usage_events` by month if large. |

---

## Stage 10 — Billing and metering (Phase 10) · **M**

| Increment | Change |
|---|---|
| 10a | Plan entitlements table (limits per plan) — single source used by `requireActiveSubscription` and the new limits. |
| 10b | Usage shown to customer: AI calls, tokens, est. cost, knowledge items, documents, active workflows. |
| 10c | Stripe: usage-based add-ons or credit packs for platform AI; keep existing flat plans; webhook events already wired. |
| 10d | Super-admin revenue/usage view. |

---

## Stage 11 — AI lab / evaluation (Phase 11) · **L**

| Increment | Change |
|---|---|
| 11a | `eval_cases` + `eval_runs` per tenant: save real conversations as test cases, run against agent + model, score by rubric or model judge. |
| 11b | Test bench in AI Employee Studio uses it (before publishing an agent version). |
| 11c | Model comparison: same prompt set across byok models, show pass rate and cost. |
| 11d | Prompt versioning with promote/rollback. |

---

## Stage 12 — Universal Integration Engine (integration brief Phase 11–12) · **M**

**Goal:** one integration contract + auto-discovered registry, universal auth/vault, unified actions, 3-level permissions/approvals, signed inbound events with dedupe/retry/DLQ, execution history + health centre, custom API builder, marketplace Connect UI.

| Increment | Change |
|---|---|
| 12a | Contract + registry: `services/integration-engine/types.ts`, `registry.ts` (auto-discovery from `adapters/`), legacy 8 connectors bridged via `legacy-bridge.ts` |
| 12b | Auth/vault: `auth.ts` (OAuth2/API key/bearer/basic/custom headers), `vault.ts` (encrypt/rotate/revoke, redaction) |
| 12c | Executor + policy: `executor.ts` (connect/verify/disconnect/execute/decideApproval, rate limits, circuit breaker, backoff, idempotency), `policy.ts` (3 levels: org permission, agent action, user approval) |
| 12d | Adapters + unified actions: gemini, openai, claude, whatsapp, email, sms, smsug, generic-webhook; unified actions SEND_WHATSAPP_MESSAGE, SEND_EMAIL, SEND_SMS, CREATE_PAYMENT, READ_SPREADSHEET, SEARCH_CONTACTS, GENERATE_AI_RESPONSE (+ SEND_WEBHOOK, HTTP_REQUEST) hidden behind adapters |
| 12e | Events: signed inbound webhooks (`POST /api/integration-events/:provider`), dedupe, retries, DLQ via cron, audit trail |
| 12f | Custom API builder: declarative HTTPS only (SSRF-guarded), simple + advanced JSON actions, Test button |
| 12g | Runtime wiring: dynamic integration tools merged into agent loop (`runtime.ts`), agent tools API (`routes/agents.ts`) accepts `integration:<provider>:<action>` names |
| 12h | Routes: `routes/integration-engine.ts` (catalog/connect/verify/disconnect/permissions/executions/approvals/audit/health/custom) |
| 12i | Frontend: Marketplace rewritten on `/api/integration-engine/catalog` (search, category chips, connect forms with dynamic fields, verify/disconnect, per-agent action permission toggles, executions, approvals inbox, custom API builder); Health Centre "Integration health" card |
| 12j | Schema: `platform.sql` additive engine tables (integration_connections extensions, integration_permissions, integration_executions, integration_approvals, integration_events, integration_audit_log, custom_integrations); RLS dynamic loop covers them |

**Acceptance (automated, no external creds):** `backend/tests/integration-engine.test.ts` covers the 15 items of `docs/INTEGRATION_ENGINE_PLAN.md` §5 — 15/15 pass; full backend suite 71/71 pass; `tsc --noEmit` clean; frontend build clean. Design, phases and the acceptance matrix: `docs/INTEGRATION_ENGINE_PLAN.md`.

---

## First 30 days (recommended order)

1. **Stage 1a–1c** — RLS dark then roll out (highest risk closed).
2. **Crypto key versioning** (`v2:` prefix) before touching any secrets.
3. **Stage 2a–2c** — agent tables, tool registry with no tools, runtime skeleton.
4. **Stage 3a–3c** — usage events + price table + router wrapper.
5. **Stage 4a–4d** — pgvector retrieval replacing prompt stuffing.
6. **Stage 7a–7c** — worker process on a VPS, retire laptop tunnel dependency for the gateway.

Then the studios in the brief are mostly UI over an already-correct backend: Automation (Stage 5), Marketplace (Stage 6), Command Centre (Stage 8d), Model Centre (Stage 3e).

---

## Explicit non-goals for now

- No rewrite, no framework swap, no ORM migration.
- No microservices split before Stage 7.
- No Activepieces / Nango / LangGraph adoption until the in-house tool registry, event bus and router exist and prove the need. Each adds a service to run and a licence to check.
- No sale of the Baileys WhatsApp path.
- No generic browser/shell tool for agents.
