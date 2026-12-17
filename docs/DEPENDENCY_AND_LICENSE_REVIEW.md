# DEPENDENCY AND LICENSE REVIEW

**Phase 0, Step 6.** What the repo depends on today, what the brief proposes adding, and where a licence or terms-of-service risk sits.

Verified 2026-12-17. Licence texts for proposed components were fetched from the upstream `LICENSE` files at review time.

---

## 1. Current dependencies (installed)

### Backend (`backend/package.json` + root)

| Package | Licence | Note |
|---|---|---|
| express, cors, helmet, express-rate-limit, multer, pg, zod, uuid, ioredis, bullmq, axios, jsonwebtoken | MIT | permissive |
| dotenv | BSD-2-Clause | permissive |
| mammoth | BSD-2-Clause | DOCX extraction |
| nodemailer | MIT | email |
| openai | Apache-2.0 | used as generic OpenAI-compatible client |
| pdf-parse | MIT | PDF text extraction — parses untrusted input |
| @vercel/functions | MIT | serverless helpers |
| bcryptjs | MIT | **installed but unused** (passwords use PBKDF2 in `utils/crypto.ts`) — remove |
| typescript, tsx, @types/* | Apache-2.0 / MIT | dev only |

### Frontend (`frontend/package.json`)

| Package | Licence |
|---|---|
| react, react-dom, react-router-dom, tailwindcss, @tailwindcss/vite, vite, @vitejs/plugin-react, recharts, axios | MIT |
| firebase | Apache-2.0 |
| lucide-react | ISC |
| oxlint | MIT |
| typescript | Apache-2.0 |
| @types/* | MIT |

### WhatsApp gateway (`tools/baileys-gateway/package.json` + `backend/src/services/whatsapp-client.ts`)

| Package | Licence | Note |
|---|---|---|
| @whiskeysockets/baileys | MIT | **licence is fine; the terms-of-service risk is not** — unofficial WhatsApp Web automation, see §4 |
| qrcode, pino | MIT | |

### Overall

All direct dependencies are permissive (MIT / ISC / BSD / Apache-2.0).

Transitive scan of all installed packages across the three `node_modules` trees (440 packages, read from each installed `package.json` on 2026-12-17):

| Licence | Packages |
|---|---|
| MIT | 291 |
| Apache-2.0 | 85 |
| ISC | 29 |
| BSD-3-Clause | 16 |
| BSD-2-Clause | 6 |
| BlueOak-1.0.0 | 2 |
| MPL-2.0 | 2 (`lightningcss` / `lightningcss-win32-x64-msvc`, build-time CSS tool — file-level copyleft, unmodified use is fine) |
| Other permissive (0BSD, MIT-0, PSF-2.0, Zlib, "MIT AND ISC AND BSD-3-Clause") | 5 |
| Dual `MIT OR GPL-3.0-or-later` | 1 (`jszip` — MIT option chosen; no obligation) |

**No GPL-only, AGPL, SSPL, BUSL, Commons-Clause or unknown-licence package was found.**

---

## 2. Proposed stack from the brief — licence check

Fetched from each project's upstream `LICENSE` file, not from memory.

| Component | Licence (verified) | Commercial use in a hosted SaaS | Caveat |
|---|---|---|---|
| **LiteLLM** | **MIT** for the repo outside `litellm/enterprise/`; `litellm/enterprise/` is under a separate commercial licence | Yes, for the MIT parts | Never import from `litellm/enterprise/` without a licence; some proxy/SSO/audit features live there |
| **LangGraph** | MIT | Yes | LangGraph Platform (hosted) is commercial; the library is MIT |
| **BullMQ** | MIT | Yes | already in use |
| **PostgreSQL** | PostgreSQL Licence (permissive, BSD-like) | Yes | — |
| **pgvector** | PostgreSQL Licence | Yes | — |
| **Langfuse** | **MIT** outside `ee/`, `web/src/ee/`, `worker/src/ee/`, `packages/shared/src/server/ee/`; those dirs are under a separate enterprise licence | Yes, self-hosted MIT core | Keep to the MIT directories; avoid `ee/` features |
| **Activepieces** | **MIT** outside `packages/ee/` and `packages/server/api/src/app/ee/`; those are under a separate enterprise licence | Yes, MIT core | Same `ee/` boundary; also adds a large service to run |
| **Nango** | **Elastic License 2.0 (ELv2)** — **not an OSI-approved open-source licence** | **Needs a decision** — see §4 | ELv2 restricts providing the software's functionality to third parties as a service and forbids circumventing licence keys |
| **Ollama** | MIT | Yes | Model weights carry their own licences (e.g. Llama models have a community licence, Qwen is Apache-2.0) — check each model you ship |
| **OpenTelemetry** | Apache-2.0 | Yes | — |
| **Firebase Auth** | SDK Apache-2.0; service under Google terms | Yes | already in use |

**Bottom line:** everything in the suggested stack is permissive **except Nango (ELv2)**. And three components (LiteLLM, Langfuse, Activepieces) are "open core": MIT outside an `ee/` or `enterprise/` directory that is commercially licensed. Using the MIT part is fine; adding features that only exist under `ee/` is not.

---

## 3. Dependency hygiene actions

1. **Remove `bcryptjs`** from `backend/package.json` (and root if duplicated) — unused.
2. **Pin and audit** with `npm audit` in CI and a lockfile check; add `npm ls --all` licence summary to CI (e.g. `license-checker-rseidelsohn --production --onlyAllow "MIT;ISC;BSD-2-Clause;BSD-3-Clause;Apache-2.0;MIT-0;0BSD;PostgreSQL;Python-2.0;CC0-1.0"`).
3. **Model weights:** the app defaults to hosted free-tier providers (Groq/OpenRouter/Gemini) and optional local Ollama models. Record the licence of any bundled/self-hosted model (e.g. Qwen Apache-2.0 vs Llama community licence) in `docs/` before offering it as a platform model.
4. **`@whiskeysockets/baileys`** stays MIT but is subject to the terms-of-service finding below.
5. **Version drift:** `pdf-parse` and `mammoth` parse hostile input. Track CVEs for both, and keep parsing off the critical path (bounded time/size).

---

## 4. Two non-code risks that belong in this review

### 4a. Nango — Elastic License 2.0

ELv2 is source-available, **not open source**. The relevant limits:
- You may not provide the software's functionality to third parties as a managed service.
- You may not circumvent licence-key functionality.

Hosting Nango internally to power your own product's integrations is a grey area that depends on whether your customers are deemed to be receiving "Nango's functionality". For a product that **sells an AI workforce with integrations**, that is a question for a lawyer, not an engineer.

**Recommendation:** do not embed Nango in the sold platform. The existing hand-written OAuth flows (Google, Microsoft) plus a small connector interface cover the first integrations. If Nango is wanted later, either buy a commercial licence or evaluate a permissive alternative.

### 4b. Baileys — MIT code, non-compliant with WhatsApp's terms

The library licence is permissive; the use is the problem. Automation of WhatsApp Web on personal numbers can get the number banned and conflicts with WhatsApp's terms. The brief already says the commercial path is the **official Meta Cloud API**. Keep Baileys clearly limited to trials/pilots, gated in code (see `SECURITY_AUDIT.md` #2).

---

## 5. Recommendation for the first build stages

| Stage | Add | Licence | Do we need it yet? |
|---|---|---|---|
| 1 Tenancy | nothing | — | no |
| 2 Agent core | zod (already), OpenAI SDK (already) | MIT / Apache-2.0 | no new dependency |
| 3 Model router | nothing new (in-process); LiteLLM later | MIT | not yet |
| 4 Retrieval | pgvector extension (PostgreSQL Licence) | permissive | yes, one extension |
| 5 Automation | BullMQ (already) | MIT | no new dependency |
| 6 Marketplace | in-house connector layer | — | not Nango |
| 7 Workers | nothing new | — | no |
| 8 Observability | OpenTelemetry SDKs (Apache-2.0); optional self-hosted Langfuse (MIT core) | permissive | one at a time |
| 9 Scale | object storage client | permissive | later |
| 11 AI lab | nothing new | — | later |

**No licence blocker for Stages 1–5.** The only decision required is Nango, and the recommendation is to skip it.

---

## 6. Open items

- [ ] Legal sign-off if Nango is ever considered.
- [ ] Licence-checker step added to CI.
- [ ] Remove unused `bcryptjs`.
- [ ] Record model-weight licences for any self-hosted default.
