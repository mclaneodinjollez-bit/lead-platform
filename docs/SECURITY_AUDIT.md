# SECURITY AUDIT — existing Halo Halo platform

**Phase 0, Step 4.** Scope: the repository at `63994d5` and its deployed configuration. Method: static review of auth, tenancy, secrets, file handling, webhooks, AI input path. No penetration testing, no third-party scanning.

Severity: **Critical** = fix before any further customer data · **High** = fix before selling access · **Medium** = fix in the next hardening pass · **Low** = tidy-up.

---

## Summary

| # | Finding | Severity | Where |
|---|---|---|---|
| 1 | No database-level tenant isolation (no RLS) | High | `schema.sql`, all `routes/*` |
| 2 | Selling on unofficial WhatsApp Web automation (Baileys) | High (commercial) | `tools/baileys-gateway` |
| 3 | Prompt injection has no guardrail layer; impact grows sharply with tools | High (forward) | `services/ai.ts` |
| 4 | Encryption key handling: fixed salt, silent default key, no versioning | Medium | `utils/crypto.ts` |
| 5 | `super_admin` can read any tenant via `?tenant_id=` with no second check | Medium | `middleware/auth.ts` |
| 6 | Signed file links default to 30-day TTL and carry no tenant marker | Medium | `utils/file-links.ts` |
| 7 | Password KDF below current guidance; unused `bcryptjs` dependency | Medium | `utils/crypto.ts` |
| 8 | Platform AI cap is a request counter, not a spend cap | Medium | `services/ai.ts`, `ai_usage_daily` |
| 9 | Audit logging is best-effort and mutable | Low | `utils/audit.ts` |
| 10 | JWT: 7-day bearer token, no rotation/revocation list | Low | `routes/auth.ts`, `config/index.ts` |
| 11 | Untrusted document parsing (`pdf-parse`, `mammoth`) runs in the request path | Low | `services/media-understanding.ts` |
| 12 | No per-tenant rate limit on authenticated writes | Low | `app.ts` |

---

## Positive controls already in place

- **No secrets in git.** Only `.env.example` files are tracked; `.env*` is ignored; `.env.local` is untracked. Verified with `git ls-files`.
- **Production secret guard.** `config.ts` throws at import if `JWT_SECRET` or `ENCRYPTION_KEY` is blank in production.
- **Tenant credentials encrypted at rest.** SMTP passwords, OAuth refresh tokens, WhatsApp tokens, API keys and platform Meta creds are AES-256-GCM encrypted (`tenant_settings.*`, `platform_config.*`).
- **JWT identity re-validated per request** from the `users` row, so deactivation and role changes take effect immediately.
- **Webhook verification.** WhatsApp token/signature checks; email status webhook requires a shared secret and is rejected when unset.
- **Cron endpoint locked.** `/api/cron/followups` requires `CRON_SECRET` in production or returns 503.
- **File serving is locked down.** Only allow-listed MIME types; images only inline; `X-Content-Type-Options: nosniff`; `Content-Disposition: attachment` for everything else; `CSP: default-src 'none'; sandbox` on inline images; filename sanitised; signed access is HMAC-SHA256 with timing-safe compare.
- **Token in URL is not used for API auth** — Bearer header only; CORS allow-list with no wildcard; Helmet defaults.
- **Password reset / invite tokens stored hashed**, with expiry.
- **OAuth `state` is a signed, 10-minute JWT with a nonce.**

---

## Findings in detail

### 1. No RLS — High

**Evidence:** `schema.sql` contains zero `ENABLE ROW LEVEL SECURITY` / `CREATE POLICY` statements. Isolation relies on every handler adding `WHERE tenant_id = $n` with `req.tenantId`.

**Why it matters:** the codebase has ~13 route modules and dozens of queries. One missing predicate anywhere = cross-tenant read or write. As tenants and surfaces grow (studios, marketplace, workers), the probability of a miss rises.

**Fix (Phase 1):**
- `ALTER TABLE … ENABLE ROW LEVEL SECURITY` + `FORCE ROW LEVEL SECURITY` on every tenant table.
- Policy: `USING (tenant_id = current_setting('app.tenant_id', true)::uuid)`.
- Set `app.tenant_id` per transaction (`SET LOCAL`) in a transaction wrapper; connect as a non-owner role that cannot bypass RLS.
- Keep `service_role` bypass only for the narrow migrations/cron paths.
- Add a test that runs each endpoint's queries as tenant A and asserts zero rows from tenant B.

**Do not** enable RLS without moving `pool.query` call sites to a tenant-scoped connection — otherwise every query silently returns zero rows.

---

### 2. Unofficial WhatsApp automation — High (commercial), not a code bug

**Evidence:** `tools/baileys-gateway/server.mjs` drives WhatsApp Web via Baileys. Session for `256706001835` is active; gateway is exposed through a public tunnel.

**Risk:** violates WhatsApp's terms; numbers can be banned; exposes the business to Meta action if sold as a feature. A tunnel URL is also a moving target and an internet-exposed endpoint protected only by a 48-char instance key.

**Fix:**
- Mark the Baileys path **trial/pilot only** in code: plan-gated, labelled in the UI, off by default for paying tenants.
- The sellable path is **Meta WhatsApp Cloud API** (already implemented in `services/whatsapp.ts`).
- Add a health probe and rate limit on the gateway; treat the tunnel URL as secret (it already lives in `platform_config`).

---

### 3. Prompt injection — High forward-looking

**Evidence:** inbound message text, lead fields (`custom_data`), requirements and knowledge items all go into the prompt in `services/ai.ts#buildLeadContext`. Reply is plain text.

**Today's impact:** limited to content manipulation (e.g. a lead coaxing the bot to reveal knowledge items or claim things). No action can be executed.

**When tools land this becomes critical:** any tool callable by the model must assume attacker-controlled instructions. Required before the first tool ships:
- Tool allow-list per agent, default deny.
- Every tool declares its input schema, side effect class and tenant scope; arguments are validated by code, never trusted from the model.
- No tool accepts a raw URL, file path, SQL, or shell string from the model.
- Outbound messages/emails to *new* recipients require a policy check or human approval.
- Strip/ignore instruction-like content from retrieved knowledge; label retrieved text as data, not instructions.
- Log every tool call with input hash, result status, and tenant/agent/lead ids.

---

### 4. Encryption key handling — Medium

**Evidence:** `utils/crypto.ts`
- `getKey(secret)` derives with `scryptSync(secret, 'whatsapp-lead-salt', 32)` — a **fixed, non-secret salt**.
- Reads `process.env.ENCRYPTION_KEY` directly with a hard-coded fallback `'32-char-encryption-key-change-me!'`, bypassing `config.ts`'s production guard if called outside the config import order.
- Single unversioned key; re-encrypting is the only rotation path.

**Fix:** read the key only from `config`, remove the fallback in production, store a key identifier alongside ciphertext (`v2:` prefix), support decrypt-with-old/key-encrypt-with-new. Replace the static salt with a per-record salt or use HKDF with a versioned context string.

**Caution:** do not change the derivation until a migration can re-encrypt existing rows. Rotating the key without re-encryption makes every tenant credential unreadable.

---

### 5. `super_admin` cross-tenant access — Medium

**Evidence:** `tenantScope` lets a `super_admin` choose any tenant via `?tenant_id=` on every route. There is no separate impersonation endpoint, no reason field, no expiry.

**Fix:** restrict override to an explicit `/api/admin/tenants/:id/...` route set, or require a short-lived signed "acting as" token that records the operator and reason in `audit_logs`. Keep `super_admin` read-only where write is not required.

---

### 6. Signed file links — Medium

**Evidence:** `signFilePath` defaults to `ttlSeconds = 30 * 24 * 3600`. Signature covers `id:exp`, not tenant. A leaked link is valid for a month and works unauthenticated.

**Fix:** shorten default TTL for new links (e.g. 1–24 h); include `tenant_id` in the signed payload; keep a per-tenant key or key-id; add revocation (a per-file `revoked_at` check) for PII documents. Files served from `file_blobs` can be PII — add malware scan on upload before this is sold to third parties.

---

### 7. Password KDF — Medium

**Evidence:** `hashPassword` = PBKDF2-HMAC-SHA512, 100,000 iterations, 16-byte random salt. Current OWASP guidance for PBKDF2-HMAC-SHA512 is ~210,000 iterations. `bcryptjs` is in `package.json` but unused.

**Fix:** raise iterations and record the cost in the stored format (`pbkdf2-sha512$<iter>$salt$hash`), rehash on successful login. Remove the dead dependency.

---

### 8. AI spend cap is a counter — Medium

**Evidence:** `ai_usage_daily.requests` counts calls; the cap is compared before the call. Tokens are summed but have no price. A coarse "1000 requests" does not bound cost when a tenant supplies long messages or a model with expensive options.

**Fix:** per-request usage events with model, provider, input/output tokens and computed cost; monthly budget per tenant with hard stop; alert thresholds. Phase 3 of the roadmap.

---

## 9–12. Low findings

- **Audit log** (`utils/audit.ts`): insert failures are swallowed (`catch console.error`), and there is no retention, immutability or export policy. Make security-relevant audit writes fail closed or queue them; define retention.
- **JWT**: 7-day `jwtExpiresIn` default, no token version/rotation. Acceptable because role/active status is re-read from DB, but add a `token_version` claim for forced logout and shorten to 24 h with refresh for higher-value accounts.
- **Document parsing**: uploaded PDFs/DOCX/audio/images are parsed in the request path (`pdf-parse`, `mammoth`, external model calls). Add size/time limits (already 10 MB via multer), isolate parsing, and cap total allowed pages.
- **Rate limits**: limits are per IP and global. Add per-tenant limits on writes, AI calls, and uploads so one workspace cannot exhaust shared limits.

---

## Fix order

1. Phase 1: RLS + tenant-scoped DB role (Finding 1).
2. Key hardening with versioned ciphertext (Finding 4) — must precede any credential migration.
3. Tool-layer security model (Finding 3) — required before the first tool ships.
4. Baileys gating (Finding 2) — before any paid plan includes WhatsApp.
5. Signed-link TTL + super_admin scoping (Findings 6, 5).
6. KDF upgrade, per-tenant limits, audit durability (Findings 7, 8, 9–12).
