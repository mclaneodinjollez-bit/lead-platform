# PROJECT AUDIT — Halo Halo (existing repository)

**Phase 0, Step 1.** This document records what the repository *is* today, measured — not remembered.

- Repository: `C:\Users\JOLLY\Documents\Default Project\lead-platform`
- Branch: `main`, HEAD `63994d5`, working tree clean
- Production: https://lead-platform-one.vercel.app (Vercel project `lead-platform`)
- Audit date: 2026-12-17

---

## 1. What this system is today

A working **multi-tenant WhatsApp/email/SMS lead-conversion SaaS** with a single configurable AI assistant per workspace. It is not a demo: auth, tenancy, CRM, conversation inbox, knowledge base, follow-ups, billing and WhatsApp delivery are all implemented and deployed.

It is **not** yet the AI-workforce platform in the master brief. There are no tool-calling agents, no workflow engine, no retrieval, no per-agent permissions, no always-on worker fleet, and no observability stack.

The gap is extension work, not a rewrite. Roughly 70% of the *foundation* (identity, tenancy, CRM, channels, billing) is already sound.

---

## 2. Measured size

| Area | Measure |
|---|---|
| Backend TypeScript | ~10,198 lines across 37 files |
| Frontend TS/TSX | ~9,292 lines across 38 files |
| Database tables | 20 |
| Route modules | 13 |
| Service modules | 14 |
| Frontend pages | 23 |
| Largest service | `whatsapp.ts` (42 KB), then `ai.ts` (27 KB), `followup.ts` (19 KB) |
| Test suite | 1 file (`backend/tests/core.test.ts`) |
| Migrations | 1 idempotent `schema.sql`, applied by `db/migrate.ts` |
| CI | none |

---

## 3. Stack actually in use

**Backend** — Node 20+, Express 4, TypeScript, `pg` (raw SQL, no ORM), `jsonwebtoken`, `bcryptjs`, `zod`, `helmet`, `express-rate-limit`, `bullmq` + `ioredis`, `nodemailer`, `openai` SDK (used as a generic OpenAI-compatible client), `mammoth` + `pdf-parse` for document text, `multer` for uploads.

**Frontend** — React 19, React Router 7, Vite 8, Tailwind CSS 4, Recharts, lucide-react, Firebase JS SDK (Google sign-in only).

**Data** — PostgreSQL (Neon), `uuid-ossp` + `pgcrypto`. Uploaded files stored as `BYTEA` in `file_blobs`. Redis optional (BullMQ; falls back to DB scan).

**Deployment** — Vercel serverless. `api/index.ts` re-exports the Express app; `vercel.json` rewrites `/__/auth/*` and `/__/firebase/*` to `firebaseapp.com` and routes everything else to the function. SPA built by `npm --prefix frontend run build` from the repo root.

**Third-party services wired** — Evolution API (self-hosted), a local Baileys gateway (`tools/baileys-gateway`), Meta WhatsApp Cloud API, SMTP/Google/Microsoft OAuth for email, Stripe, Firebase Auth.

---

## 4. Data model (20 tables)

| Group | Tables |
|---|---|
| Identity | `tenants`, `users`, `team_invitations`, `email_verifications` |
| CRM | `leads`, `lead_activities`, `lead_requirements`, `conversations`, `messages` |
| Content | `requirements`, `documents`, `knowledge_items`, `file_blobs` |
| Ops | `follow_ups`, `email_logs`, `audit_logs` |
| AI | `bot_agents`, `ai_usage_daily` |
| Platform | `tenant_settings`, `platform_config` |

Observations:
- `tenant_id` is present on every tenant-owned table. Good.
- `bot_agents` exists but holds only `name`, `role`, `config JSONB`, `is_active` (unique partial index enforces one active agent per tenant).
- `ai_usage_daily` is a single counter table (requests, input/output tokens per tenant per day). No per-request ledger, no cost, no model dimension.
- **No `pgvector` extension and no embedding column anywhere.**
- **No RLS policies** — verified: zero `POLICY` / `ENABLE ROW LEVEL SECURITY` statements in `schema.sql`.

---

## 5. What is working (verified)

| Capability | Evidence |
|---|---|
| Email/password auth, JWT, role checks | `routes/auth.ts`, `middleware/auth.ts` |
| Firebase Google sign-in | `services/firebase-auth.ts`, `frontend/src/services/firebaseAuth.ts`; deployed commit `63994d5` |
| Invitations, password reset, email verification | `team_invitations`, `email_verifications`, `users.reset_token_hash` |
| Tenant isolation at app layer | every query passes `tenant_id` from `req.tenantId` |
| Leads CRUD, assignment, CSV export | `routes/leads.ts`, `utils/csv.ts` |
| Conversation inbox, messages, manual reply | `routes/conversations.ts` |
| Requirements + document upload + signed file links | `routes/requirements.ts`, `utils/file-links.ts` (HMAC, 30-day TTL) |
| Knowledge base (text + PDF/DOCX/audio/image extraction) | `routes/knowledge.ts`, `services/media-understanding.ts` |
| AI reply generation with provider fallback chain | `services/ai.ts` — circuit breaker, 25 s budget, per-workspace daily cap |
| Platform-funded free AI (Groq/OpenRouter/Gemini/Ollama) | `config/ai-providers.ts` |
| Automated follow-ups (BullMQ + DB-scan fallback) | `services/followup.ts`, `index.ts` |
| WhatsApp via 3 paths (Baileys gateway, Evolution, Meta Cloud API) | `routes/integrations.ts`, `services/whatsapp*.ts` |
| Email send (SMTP + OAuth), SMS send | `services/email.ts`, `services/sms.ts` |
| Stripe plans, checkout, webhook, subscription gating | `routes/subscription.ts`, `middleware/auth.ts#requireActiveSubscription` |
| Audit log of user actions | `utils/audit.ts`, `routes/audit.ts` |
| Live production UI | dashboard, knowledge page verified in browser today |

---

## 6. What is partial or fragile

1. **Follow-up worker runs inside the web process.** `index.ts` calls `setInterval` + `startFollowUpWorker()`; on Vercel the process is frozen between requests. The `app.ts` middleware also scans every 60 s when `REDIS_URL` is absent. Delivery depends on a Vercel cron hitting `/api/cron/followups` with `CRON_SECRET`. This is not an always-on worker.
2. **Knowledge is stuffed into the prompt.** Up to 30 items, hard-capped at 9,000 characters, no ranking, no chunking, no citations. A large knowledge base silently loses items.
3. **One assistant per tenant.** `bot_agents` exists but activating an agent copies its config into `tenant_settings`; there is no per-agent channel, tool set, or runtime.
4. **AI has no tools.** It can only produce text. No function calling, no action execution, no permission model.
5. **No workflow engine.** Automation = fixed follow-up schedule. `docs/activepieces-workflows.md` describes an intention, not an integration.
6. **WhatsApp trial path is unofficial.** Baileys drives WhatsApp Web. Acceptable for pilots, not sellable (see `SECURITY_AUDIT.md`).
7. **No observability.** `console.log` / `console.error` only. No traces, no metrics, no LLM trace store.
8. **Files live in Postgres.** `file_blobs.data BYTEA` works on serverless but will not scale past a modest volume and bloats backups.
9. **Single test file.** No regression net for a change of this size.
10. **No RLS.** Isolation is one forgotten `WHERE` away from a cross-tenant leak.

---

## 7. Risk register (top 8)

| # | Risk | Severity | Where |
|---|---|---|---|
| 1 | Cross-tenant data leak from a missed `tenant_id` filter | High | all `routes/*` |
| 2 | Selling on unofficial WhatsApp automation → number bans, Meta action | High | `tools/baileys-gateway` |
| 3 | Prompt injection becomes code execution once tools exist | High (future) | `services/ai.ts` |
| 4 | Follow-up duplicate/lost sends under serverless freeze | Medium | `services/followup.ts` |
| 5 | Fixed salt + default key fallback in crypto helper | Medium | `utils/crypto.ts` |
| 6 | `super_admin` can read any tenant via `?tenant_id=` with only an audit row | Medium | `middleware/auth.ts` |
| 7 | Platform AI quota is a daily counter, not a spend cap | Medium | `ai_usage_daily` |
| 8 | No test net for a 20k-line codebase | Medium | `tests/` |

---

## 8. Audit conclusion

**Do not rebuild.** Extend.

- Keep: auth, tenancy plumbing, CRM, inbox, knowledge storage, channel adapters, billing, signed files.
- Harden first: tenant isolation (RLS), crypto key handling, worker separation.
- Add in this order: agent runtime with tools → model router with cost ledger → retrieval → workflow engine → marketplace → observability.

See `IMPLEMENTATION_ROADMAP.md` for the staged order and `FEATURE_GAP_ANALYSIS.md` for the per-studio gap.
