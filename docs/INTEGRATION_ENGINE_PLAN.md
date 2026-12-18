# Halo Halo Universal Integration Engine — Architecture Assessment & Plan

Date: 2026-12-17
Scope: Universal Integration Engine on the existing `lead-platform` codebase (Express + PostgreSQL + React/Vite).
Principle: extend what already works. No rewrite, no framework swap, no duplicate integration paths.

---

## 1. What exists today (Phase 1 audit)

| Area | Existing implementation | Used by |
|---|---|---|
| Integration catalogue | `backend/src/services/integrations/connectors.ts`: 8 static connectors (slack, webhook, telegram, notion, hubspot, shopify, stripe, google_sheets), each with field schema + live `test()` | `/api/marketplace` routes |
| Connection storage | `integration_connections` (tenant_id, provider, status configured/connected/error/disabled, clear `config`, `credentials_encrypted`) | Marketplace, `getConnectedIntegration()` |
| Credential encryption | `backend/src/utils/crypto.ts`: versioned AES-256-GCM `v2:` format with key rotation (`ENCRYPTION_KEY_V2`), legacy decrypt | Tenant settings, connectors |
| Channel integrations | WhatsApp (Evolution/Baileys gateway + Meta Cloud API in `whatsapp-client.ts`, `routes/integrations.ts`), Email (SMTP/OAuth in `email.ts`, `email-oauth.ts`), SMS (Twilio/Vonage/custom in `sms.ts`), all configured via `tenant_settings` | Settings → Integrations, follow-ups, workflows, agent runtime |
| AI providers | `config/ai-providers.ts` presets (groq, openrouter, gemini, ollama, lmstudio, openai, dify, custom), `services/ai.ts` provider chain, `model-router.ts` pricing/budget/usage ledger, Model Centre routes | AI replies, agent runtime |
| Agent tools | `services/agents/tools.ts` static `AGENT_TOOLS` registry (default-deny), `agent_tools` allow-list, `services/agents/runtime.ts` bounded loop (zod validation, caps, action log) | AI Employee Studio, WhatsApp runtime |
| Events / automation | `workflow_events` unique dedupe, `workflow_runs` queue, `workflow_deliveries` idempotency, `services/automation.ts` `emitEvent()` + `processDueWorkflowRuns()`; `/api/webhooks/*` receivers | Automations, cron tick |
| Cron / worker | `/api/cron/followups` drains follow-ups + workflow runs, writes `worker_heartbeats` | Vercel daily cron + local 1-min Windows task |
| Security | JWT auth, tenant scope middleware, RBAC (`requireRole`), audit logs, `helmet`, rate limits, RLS dark rollout (dynamic coverage of every `tenant_id` table), SSRF guard (`isSafeHttpUrl`) | Whole API |
| Studio UI | `Marketplace.tsx` (catalogue + inline connect form + test), `Settings.tsx`/`IntegrationSetup.tsx` (channel setup incl. WhatsApp QR/Meta), `AIEmployees.tsx` (tool toggles), `HealthCentre.tsx` | Frontend |

### Gaps versus the directive

1. No standardized integration contract: connectors only expose a form + `test()`, no actions, triggers, unified action names, limits or permissions metadata.
2. Connections know only `configured / connected / error / disabled`; no `auth_expired`, `reauth_required`, token expiry, rotation/revocation audit.
3. No per-agent, per-action permissions (the only allow-list is the static agent tool registry). No approval gate for sensitive actions. No execution history, no rate limits, no circuit breaker.
4. No generic inbound event engine (signature verification + idempotency + retry + DLQ) for integration events; existing webhook routes are provider-specific.
5. Marketplace is a static 8-item list; no search/category filters, no custom API builder, no health per integration.
6. AI capabilities (generate response) and channel send capabilities are not exposed as uniform agent tools.
7. Claude/Anthropic has no adapter today (AI chain is OpenAI-compatible only).

---

## 2. Design (mapped to the existing stack)

### 2.1 Module layout (new code)

```
backend/src/services/integration-engine/
  types.ts          contract types (IntegrationDefinition, actions, auth, context, results)
  http.ts           SSRF guard, default fetch transport (timeouts), backoff/jitter helpers, error classification
  vault.ts          seal/open/merge/redact credential helpers on top of utils/crypto.ts
  auth.ts           universal auth header/query injection, OAuth2 refresh, connection state resolution
  policy.ts         pure permission / rate-limit / circuit-breaker / backoff decisions
  registry.ts       auto-discovered adapter registry (scans adapters/ at load)
  adapters/         gemini, openai, anthropic, whatsapp, email, sms, smsug, generic-webhook
  legacy-bridge.ts  adapts the existing 8 connectors into the contract (adds real actions for stripe/hubspot)
  custom.ts         custom API integration builder → definition
  repository.ts     IntegrationRepository interface + PostgreSQL implementation
  executor.ts       connect / verify / execute / approvals / disconnect (injectable deps for tests)
  agent-tools.ts    automatic agent discovery of granted integration actions
  events.ts         inbound event verification, dedupe, retry, DLQ
  health.ts         per-integration health aggregation
  service.ts        production singletons (pg repo, executor, resolver)
backend/src/routes/integration-engine.ts   authenticated API
app.ts additions: mount router, public event receiver, extend cron tick, rate-limiter skips
```

### 2.2 Data model (additive, idempotent in `platform.sql`)

- Extend `integration_connections`: `auth_type`, `auth_status`, `token_expires_at`, `scopes`, `webhook_token`, `disabled_at`, `connected_by`, `last_verified_at`, `metadata`; widen status check to include `auth_expired`, `reauth_required`. Existing rows/routes stay compatible.
- `integration_permissions` — per agent + provider + action: `enabled`, `require_approval`, `limits` (max/minute, hour, day). Absent row = denied. Sensitive actions always need approval.
- `integration_executions` — every engine execution attempt: status, redacted request/response, http status, latency, attempts, approval link, idempotency key.
- `integration_approvals` — pending/approved/rejected/executed/failed requests for sensitive/approval-gated agent actions, with expiry.
- `integration_events` — inbound events with signature validity, unique `(tenant_id, provider, external_id)` dedupe, retry schedule, DLQ.
- `integration_audit_log` — credential lifecycle events (connect, verify, rotate, disconnect, refresh, execute, approval decisions) without secrets.
- `custom_integrations` — tenant-owned custom API definitions (base URL, auth type, actions with method/path/description/sensitivity/input schema, test method/path).
- All new tables carry `tenant_id` → covered by the existing dynamic dark-RLS block in `rls.sql` (no change needed; migration re-applies RLS).

### 2.3 Connection lifecycle

Server-side canonical states: `not_connected`, `connecting` (saved unverified), `connected`, `auth_expired`, `error`, `reauth_required`, `disabled`.
Rules:
- Only `connected` (with unexpired token, or refreshable OAuth2) can execute.
- Credentials are verified live BEFORE replacing a working connection; a failed re-verify never breaks an existing connected integration.
- Disconnect clears encrypted credentials + webhook token, sets `disabled`; execution returns denied.
- Expired OAuth2 with `refresh_token` → automatic refresh, on failure state becomes `auth_expired`/`reauth_required`.
- Secrets are write-only from the API; never returned, never logged (execution request/response redacted).

### 2.4 Execution engine

`execute({tenantId, provider, action, args, agentId?, userId?, approvalId?, idempotencyKey?})`
1. Resolve definition (static registry or tenant custom row) and connection (tenant-scoped).
2. Check state → deny/disconnect/reauth handling.
3. If invoked by an agent: permission row must exist + be enabled; rate limits (permission/action/definition) checked from execution history; sensitive or flagged actions create a pending approval + `awaiting_approval` result. Approved requests must match tenant/provider/action/agent and be unexpired/unused.
4. Validate args (zod / JSON schema), check circuit breaker (failure stats window).
5. Run adapter with timeout + bounded retries on retryable failures (network, 429, 5xx) with exponential backoff; explicit `idempotencyKey` returns cached completed result.
6. Persist execution outcome (status, latency, http status, redacted payload), audit, optional AI usage ledger hook, notification hook on failures.

### 2.5 Unified actions and adapters (Phase 3)

| Unified action | Tool name | Adapter(s) |
|---|---|---|
| `GENERATE_AI_RESPONSE` | `generate_ai_response` | gemini, openai, anthropic (Claude) — each verified live (`/models`) and calls its real API; usage fed to `ai_usage_events`; no silent cross-provider fallback |
| `SEND_WHATSAPP_MESSAGE` | `send_whatsapp_message` | whatsapp — verifies live via existing `getWhatsAppService(tenantId).getStatus()` (Evolution/Meta), sends via existing service |
| `SEND_EMAIL` | `send_email` | email — verifies via existing `EmailService.verify()`, sends via `sendEmail()` |
| `SEND_SMS` | `send_sms` | sms (workspace Twilio/Vonage/custom settings), smsug (REST endpoint + Bearer token with required verify URL) |
| `SEND_WEBHOOK` | `send_webhook` | generic_webhook (HMAC-SHA256 signed, idempotency header, retries); legacy webhook/Zapier connector also bridged |
| `CREATE_PAYMENT` | `create_payment` | stripe bridge (PaymentIntent creation; sensitive → approval) |
| `SEARCH_CONTACTS` | `search_contacts` | hubspot bridge (CRM contacts search) |
| `READ_SPREADSHEET` | `read_spreadsheet` | available to custom API actions declaring this unified name (no fabricated vendor support) |
| `HTTP_REQUEST` | per custom action | custom API integrations (SSRF-safe HTTPS, secret-injected auth, response truncation, test button) |

Legacy connectors remain listed (bridged) so nothing regresses; their verification is the existing live `test()`.

### 2.6 Events engine

`POST /api/integration-events/:provider?token=<connection webhook token>` (public, fast 202 ack):
- token resolves the tenant + connection (tenant isolation from the token, never from body).
- constant-time HMAC-SHA256 verification (`x-halo-signature`, `x-hub-signature-256`, `x-webhook-signature`) against the connection signing secret; invalid → 401, not stored.
- idempotency: `x-idempotency-key` / `x-event-id` / payload id / SHA-256(raw body); duplicates acked without reprocessing.
- stored `received`; processing emits into existing `workflow_events` (extending allowed event types with `integration.event`) and calls adapter `handleEvent`; failures retried with exponential backoff by the cron tick, moved to `dlq` after 5 attempts.

### 2.7 API surface (new, additive)

All authenticated under `/api/integration-engine` (tenant-scoped):
- `GET /catalog?q=&category=` — definitions + tenant connection state + permissions summary + webhook URL.
- `POST /:provider/connect` (admin/manager) — validate + live verify + save; `POST /:provider/verify`; `POST /:provider/disconnect`.
- `GET /:provider/permissions`, `PUT /:provider/permissions`.
- `POST /:provider/actions/:action/run` — manual action run (admin/manager).
- `GET /executions`, `GET /approvals?status=`, `POST /approvals/:id/decide`.
- `GET /health`, `GET /audit`.
- `GET /custom`, `POST /custom`, `POST /custom/test`, `DELETE /custom/:key`.

Existing `/api/marketplace`, `/api/integrations/*`, `/api/agents/*` routes keep working.

### 2.8 Agent auto-discovery (Phase 4)

- Runtime loads static enabled tools plus integration tools derived from enabled `integration_permissions` joined with `connected` integrations. No agent rebuild needed after connecting/permission change.
- Tool name is the unified tool name (e.g. `send_email`), disambiguated as `<tool>__<provider>` only when two granted providers expose the same unified action.
- Runtime still validates arguments and caps writes; executor re-checks permissions server-side (never trusts the model or UI).
- AI Employee Studio tool list (`GET /api/agents/:id/tools`, `PUT`) merges integration actions, mapping toggles onto `integration_permissions`.

### 2.9 Marketplace & health UI (Phases 5–6)

- `Marketplace.tsx` rebuilt on `/api/integration-engine/catalog`: search, category filters, status badges for all 7 states, inline connect/reauthorize form, disconnect, re-verify, per-agent permissions & approval toggles, execution history, health summary, approvals inbox, and custom API builder (simple form + advanced JSON actions + Test button). Mobile-responsive single column.
- `HealthCentre.tsx` adds an integrations health card fed by `/health`.
- Typing/other studios keep working; existing Settings channel flows untouched.

### 2.10 Reliability

- Timeouts per action/definition (default 15s, WhatsApp 30s), retries with exponential backoff+jitter for retryable failures, idempotency, DB-backed rate limits, failure-based circuit breaker, structured redacted logs via `logEvent` + `system_events`, audit log for credential lifecycle.

---

## 3. Phases (as executed)

1. **Phase 1 — Audit**: this document (inspected modules listed above).
2. **Phase 2 — Foundation**: schema, types, http/SSRF, vault, auth, policy, registry, repository, executor, routes, tests.
3. **Phase 3 — First integrations**: gemini, openai, anthropic, whatsapp, email, sms, smsug, generic_webhook, legacy bridge actions (stripe/hubspot).
4. **Phase 4 — Discovery & permissions**: agent-tools module, runtime integration, agents route merge, approvals.
5. **Phase 5 — Marketplace UX**: catalog API + rebuilt Marketplace page + custom API builder.
6. **Phase 6 — Reliability & health**: retries, breakers, rate limits, executions, events engine + cron, health API + Health Centre card.
7. **Phase 7 — Expansion**: custom API unified actions, additional legacy bridges, docs.

## 4. Security notes

- Tenant id always taken from JWT tenant scope (routes) or resolved from the unguessable webhook token (events); every SQL statement filters `tenant_id`.
- Credentials encrypted with `utils/crypto.ts` v2; API never returns them; execution logs redact known secret keys and truncate payloads.
- SSRF: outbound URLs must be public HTTPS, no credentials in URL, private/loopback/link-local blocked; redirects disabled in fetch transport.
- Webhook signatures compared with `crypto.timingSafeEqual`.
- Sensitive agent actions require explicit approval by an authenticated admin/manager; approvals expire after 24h; approval must match tenant + provider + action + agent and is single-use.
- No secrets in frontend bundles, logs or prompts.

## 5. Acceptance-test matrix (automated, no external creds required)

Using an in-memory repository + stub HTTP transport against the real executor/adapters/policy/event modules:

1. Invalid credentials rejected (verify fails → not connected, detail returned).
2. Live verification on connect (stub provider 200 → connected).
3. Agent discovery reflects granted integration actions; connect + grant makes tool available without rebuild.
4. Tool usable without rebuilding agent (runtime tool list derives dynamically).
5. Disconnect makes action unavailable (denied, not executed).
6. Expired credentials → `reauth_required`/`auth_expired`; OAuth refresh success/failure paths.
7. Tenant isolation (tenant B cannot see/execute tenant A connection, permission, approval, custom integration, event).
8. Failure isolation (failing integration does not affect other integrations' executions).
9. Execution history recorded (success, failure, denied, awaiting approval).
10. Approval enforcement (sensitive action blocked pending approval; wrong tenant/expired/reused approval rejected; approving executes once).
11. Server-side permission enforcement (agent without permission denied even if it calls executor directly).
12. Rate limit enforcement + circuit breaker behavior.
13. Event signature verification + idempotent dedupe + retry → DLQ.
14. Custom API validation + test + SSRF rejection.
15. Full lifecycle: connect → discover → execute → approval → rotate/fail verify keeps working connection → auth expiry → reauth → disconnect.

Manual/live verification after deploy: production smoke on `/api/integration-engine/catalog` with a temporary tenant (cleaned after), confirming migration applied and existing `/api/marketplace`, `/api/health-centre`, `/health` still work.
