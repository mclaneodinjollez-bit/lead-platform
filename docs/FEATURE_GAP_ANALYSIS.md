# FEATURE GAP ANALYSIS — master brief vs today

**Phase 0, Step 3.** Every row is a judgement against observed code, not against the pitch.

Legend: **Have** = shipped and usable · **Partial** = some of it exists, not usable as specified · **Missing** = nothing in the repo.

---

## 1. The six studios

### AI Employee Studio

| Spec requirement | Status | What exists | What is missing |
|---|---|---|---|
| Create named AI employees | Partial | `bot_agents` table, `routes/agents.ts` (CRUD, presets, activate) | Only one can be active per tenant (unique partial index); no multi-employee roster |
| Role, personality, instructions | Partial | `role`, `bot_tone`, `bot_about`, `bot_services`, `bot_rules`, `ai_system_prompt` | No per-employee prompt versioning, no test bench against a saved transcript |
| **Tools / actions** | Missing | — | No tool registry, no function schemas, no executor |
| **Permissions and limits** | Missing | — | No per-tool allow-list, no spend/rate limits per employee, no approval step |
| **Audit trail per action** | Partial | `audit_logs` records *user* actions only | Nothing records what an agent did, with which tool, on which record |
| **Human handover** | Partial | `bot_handoff_keywords` + conversation status | No handover queue, no SLA, no assignment, no context summary for the human |
| **Escalation policy** | Missing | — | No rules engine for "when to escalate" |
| Channel binding | Partial | One WhatsApp number per tenant | No per-employee channel or inbox |
| Draft vs live | Missing | — | No staging/publish cycle |

**Verdict:** the config form exists; the *employee* does not. This is the largest single gap.

---

### Automation Studio

| Requirement | Status | Exists | Missing |
|---|---|---|---|
| Visual workflow builder | Missing | — | Triggers, steps, branches, canvas |
| Trigger catalogue | Partial | webhook, follow-up schedule | No event bus, no "lead qualified", "message received", "time elapsed" triggers |
| Action catalogue | Partial | send WhatsApp / email / SMS, update lead | No tag, assign, webhook-out, delay, condition, AI step |
| Run history | Partial | `follow_ups` rows with status/attempts/lock | No generic `workflow_runs` / `workflow_steps` |
| Retries + dead-letter | Partial | `attempts`, `locked_until`, `status='failed'` on follow-ups | No DLQ, no replay, no alerting |
| Templates | Missing | — | Starter workflows |

**Verdict:** one hard-coded automation (follow-ups). The spec needs a general engine.

---

### Model Centre

| Requirement | Status | Exists | Missing |
|---|---|---|---|
| Provider catalogue | Have | 8 presets incl. Groq/OpenRouter/Gemini/Ollama/LM Studio/Dify/custom (`config/ai-providers.ts`) | Catalogue is hard-coded in TS, not editable |
| Per-workspace keys | Have | `tenant_settings.ai_*`, encrypted | No key rotation, no last-used/last-error display |
| Platform free tier | Have | server keys, daily cap 1000 | Cap is a request count, not a spend cap |
| **Routing policy** | Partial | fixed chain order + circuit breaker | No quality/cost/latency routing, no per-task model choice |
| **Cost tracking** | Partial | `ai_usage_daily` tokens/requests | No per-request ledger, no price table, no per-model or per-agent cost |
| **Budgets** | Missing | — | No monthly budget, no hard stop, no alerts |
| Health / latency | Missing | circuit breaker is in-memory only | No dashboard, no history |
| Model catalogue sync | Missing | — | No pull from provider APIs |

---

### Integration Marketplace

| Requirement | Status | Exists | Missing |
|---|---|---|---|
| Integration list with in-place config | Partial | `components/IntegrationSetup.tsx`, Settings → Integrations | Not a marketplace; no categories, search, or install/uninstall |
| WhatsApp | Have | 3 paths (Baileys / Evolution / Meta Cloud API) | Meta path blocked on a Meta app |
| Email | Have | SMTP + Google/Microsoft OAuth | No inbound email parsing |
| SMS | Partial | `services/sms.ts` send only | No provider account linking, no inbound |
| CRM / Sheets / Slack / Calendar | Missing | — | All of it |
| OAuth broker | Missing | hand-rolled Google/Microsoft flows | No generic connector layer |
| Health / last sync | Missing | — | No status per connection |

---

### Knowledge Centre

| Requirement | Status | Exists | Missing |
|---|---|---|---|
| Add text facts | Have | `knowledge_items`, Knowledge page | — |
| Upload files | Have | PDF/DOCX/audio/image → extracted text, stored in `file_blobs` | No page-level citations |
| **Retrieval** | Missing | prompt stuffing, 30 items, 9,000-char hard cap | No chunking, no embeddings, no `pgvector`, no ranking |
| **Citations / grounding** | Missing | instruction says "do not invent" | Nothing verifies the answer against a source |
| Refresh / re-index | Missing | — | No re-extraction when a file changes |
| Scoping | Partial | all items visible to the one assistant | No per-agent or per-collection scope |
| Size limits | Partial | silent truncation | No warning when items are dropped from the prompt |

**Verdict:** storage is fine; retrieval is the gap. Silent truncation is a correctness bug today, not just a scale issue.

---

### Command & Health Centre

| Requirement | Status | Exists | Missing |
|---|---|---|---|
| System health | Partial | `GET /health`, Settings "Platform readiness" checklist | No live board, no dependency checks (DB, Redis, providers, gateway) |
| Job/queue view | Missing | — | No queue depth, no failed jobs, no retry from UI |
| Provider health | Missing | in-memory breaker | No persisted status |
| Error feed | Missing | `console.error` | No captured errors, no grouping |
| Usage per tenant | Partial | `ai_usage_daily` | No UI, no cost |
| Audit | Have | `audit_logs` page | No retention policy, no export, not append-only |

---

## 2. Phase-by-phase against the master brief

| Phase | Brief | Today | Gap size |
|---|---|---|---|
| 0 | Audit, no destructive change | this doc set | done |
| 1 | Tenancy hardening | app-layer only, no RLS | **M** |
| 2 | Agent core | one config form | **XL** |
| 3 | Model router + cost | fixed chain + token counter | **L** |
| 4 | Knowledge retrieval | prompt stuffing | **L** |
| 5 | Automation engine | follow-ups only | **XL** |
| 6 | Integration marketplace | settings panel | **L** |
| 7 | Always-on workers | serverless timer + cron | **M** |
| 8 | Scale | single DB, blobs in DB | **L** |
| 9 | Observability | console only | **M** |
| 10 | Billing / metering | Stripe plans + request cap | **M** |
| 11 | AI lab (evals, experiments) | none | **L** |

---

## 3. What the brief asks for that must **not** be built on the current path

| Brief line | Current path | Decision |
|---|---|---|
| Sellable WhatsApp | Baileys (unofficial) | Keep for pilots only; Meta Cloud API is the commercial path. Already the stated decision — enforce it in code (trial flag + UI label). |
| "No unrestricted system access" | nothing exists | Build the tool layer with a default-deny allow-list from day one. Do not ship a generic shell/browser tool. |
| "No faked integrations" | mostly honest already | Extend the existing "awaiting configuration" pattern; never show a green tick without a live check. |
| "Verify dependency licences" | not done | `DEPENDENCY_AND_LICENSE_REVIEW.md` — one proposed dependency (Nango) is **not** permissively licensed. |

---

## 4. Highest-value, lowest-risk first moves

1. **RLS + tenant-scoped DB role** — closes the worst risk, no UI change.
2. **Tool registry skeleton with zero tools enabled** — establishes the permission and audit shape before any capability exists.
3. **Cost ledger** — add `ai_usage_events` (one row per call) beside the daily counter. Cheap now, painful to backfill later.
4. **Retrieval** — pgvector + chunking replaces the silent 9,000-char truncation.
5. **Workflow runs table** — generalise the follow-up claim pattern into `workflow_runs`.

Everything else in the brief depends on these five.
