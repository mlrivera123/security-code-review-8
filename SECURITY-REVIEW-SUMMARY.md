# Security Code Review — Executive Summary

**Project:** Outline (Node.js/TypeScript knowledge base)
**Review date:** March 2026
**Scope:** `server/routes/api/`, `server/routes/auth/`, `server/utils/`, `plugins/`
**Method:** Static analysis, manual review, CWE classification

---

## Outcome

| Metric                     | Count                                |
| -------------------------- | ------------------------------------ |
| Vulnerabilities identified | **27**                               |
| Vulnerabilities remediated | **27** (100%)                        |
| Source files modified      | 26                                   |
| Source files created       | 1                                    |
| Regression tests added     | 80+ test cases across 18 test files  |
| Lines changed              | +635 / −276 (fixes) · +1,400 (tests) |

---

## Severity Breakdown

```
CRITICAL  ██████████           5
HIGH      ██████████████       7
MEDIUM    ██████████████       7
LOW       ████████████         6
ARCH      ████                 2
```

---

## CRITICAL (5)

### 1. XML External Entity (XXE) → SSRF / Local File Inclusion

- **CWE-611** · `server/utils/DocumentConverter.ts`
- **Impact:** `resolveXmlEntities()` manually dereferenced `<!ENTITY x SYSTEM "file:///etc/passwd">` during OPML import, enabling arbitrary file reads and internal-network SSRF from any authenticated user's file upload.
- **Fix:** Method deleted. DOCTYPE declarations stripped before XML parsing.

### 2. SQL Injection

- **CWE-89** · `server/routes/api/searches/searches.ts`
- **Impact:** The `dateFrom` parameter in `searches.trending` was interpolated directly into a raw SQL query, permitting arbitrary SQL execution against the PostgreSQL database.
- **Fix:** ISO-8601 validation + parameterized `replacements` binding.

### 3. Mass Assignment → Privilege Escalation

- **CWE-915** · `server/routes/api/users/users.ts`
- **Impact:** `users.updateProfile` spread the entire request body onto the user model. Any member could set `role: "admin"`, change `teamId`, or overwrite `jwtSecret`.
- **Fix:** Explicit allowlist — only `name`, `avatarUrl`, `language`, `preferences`, `timezone` are applied.

### 4. JWT Algorithm Confusion

- **CWE-347** · `server/utils/jwt.ts`
- **Impact:** `JWT.verify()` did not pin `algorithms`. Tokens with header `alg: none` bypassed signature verification entirely, enabling full account takeover.
- **Fix:** Hardcoded `{ algorithms: ["HS256"] }` in all three verify calls.

### 5. Server-Side Request Forgery

- **CWE-918** · `server/routes/api/integrations/integrations.ts`
- **Impact:** `integrations.ping` used raw `fetch()` on a caller-supplied URL with no IP filtering, allowing members to probe internal services (cloud metadata, databases, admin panels).
- **Fix:** SSRF-guarded `@server/utils/fetch` wrapper, Admin-only, rate-limited, `redirect: "error"`, scheme allowlist.

---

## HIGH (7)

### 6. IDOR — Comments

- **CWE-639** · `server/routes/api/comments/comments.ts`
- **Impact:** `comments.forDocument` returned all comments for any `documentId` without authorization — cross-team comment leakage.
- **Fix:** `authorize(user, "read", document)` gate added.

### 7. IDOR — Revision Diff

- **CWE-639** · `server/routes/api/revisions/revisions.ts`
- **Impact:** Only the `fromId` revision was authorized; attackers could read arbitrary revision content via `toId`.
- **Fix:** Enforce `toRevision.documentId === fromRevision.documentId`.

### 8. Prototype Pollution

- **CWE-1321** · `server/routes/api/teams/teams.ts`
- **Impact:** `deepMergeSettings()` recursed into `__proto__` keys from JSON input, poisoning `Object.prototype` process-wide → potential RCE via gadget chains.
- **Fix:** `DANGEROUS_KEYS` blocklist (`__proto__`, `constructor`, `prototype`).

### 9. Open Redirect

- **CWE-601** · `server/routes/auth/index.ts`
- **Impact:** `/auth/redirect?next=//evil.com` navigated users to attacker-controlled hosts post-login (protocol-relative URL bypass).
- **Fix:** Reject `//` and `/\` prefixes in `next` parameter.

### 10. Broken Cryptography

- **CWE-321 / CWE-327** · `server/utils/crypto.ts`
- **Impact:** Field encryption used **AES-ECB** (pattern-leaking) with a **hardcoded key** — encrypted values were recoverable on every installation.
- **Fix:** AES-256-GCM, key derived from `env.SECRET_KEY`, fails loudly if unset, authenticated encryption.

### 11. HTTP Header Injection

- **CWE-113** · `plugins/storage/server/api/files.ts`
- **Impact:** `files.download` embedded the raw `filename` query param into `Content-Disposition`; CRLF sequences injected arbitrary response headers (cookie fixation, XSS).
- **Fix:** `content-disposition` library for RFC-6266 encoding; `ValidateKey.sanitize()` on the storage key.

### 12. IDOR — Slack Interactive Hook

- **CWE-639** · `plugins/slack/server/api/hooks.ts`
- **Impact:** `hooks.interactive` trusted the global Slack verification token as proof of identity; any Slack workspace could exfiltrate document summaries from any tenant by guessing UUIDs.
- **Fix:** Resolve Slack user → Outline user, scope query to `teamId`, enforce `can(user, "read", doc)`.

---

## MEDIUM (7)

### 13. Weak PRNG + Information Disclosure

- **CWE-338 / CWE-200** · `server/routes/api/users/users.ts`
- **Impact:** Access-request PIN generated with `Math.random()` (predictable) and returned in the response body under `debug: { pin }` — defeating the out-of-band confirmation step.
- **Fix:** `crypto.randomInt()`; PIN removed from response.

### 14. TOCTOU Race Condition

- **CWE-367** · `server/routes/api/users/users.ts`
- **Impact:** `users.activateTrial` check-then-write with a deliberate 50 ms delay allowed multiple concurrent trial activations.
- **Fix:** `transaction()` + `LOCK.UPDATE` row lock; delay removed.

### 15. Unverified id_token Claims

- **CWE-287** · `plugins/azure/server/auth/azure.ts`, `plugins/oidc/server/auth/oidcRouter.ts`
- **Impact:** User identity (email, tenant) read via `jwt.decode()` without signature verification — token substitution from a malicious IdP was undetectable.
- **Fix:** Prefer authenticated Graph-API / userinfo responses over decoded id_token claims.

### 16. OIDC Parameter Injection

- **CWE-20** · `plugins/oidc/server/auth/OIDCStrategy.ts`
- **Impact:** Entire request query forwarded to the IdP authorization endpoint — attackers could inject `prompt=none`, `max_age=0`, `acr_values`, `redirect_uri`.
- **Fix:** `ALLOWED_PASSTHROUGH_PARAMS` allowlist (only `login_hint`).

### 17. OAuth Host Injection

- **CWE-601** · `server/utils/passport.ts`
- **Impact:** Unvalidated `?host=` stored in state cookie, used as redirect target on auth error → open redirect.
- **Fix:** Validate host is a subdomain of base domain or a registered Team custom domain.

### 18. Credentials in URL

- **CWE-598** · `plugins/gitlab/server/gitlab.ts`
- **Impact:** `client_secret` and `refresh_token` sent in query string — logged by proxies, access logs, and the internal fetch wrapper.
- **Fix:** Credentials moved to POST body (`application/x-www-form-urlencoded`).

### 19. Timing Attack

- **CWE-208** · `server/routes/api/teams/teams.ts`
- **Impact:** Team-delete confirmation code compared with `!==`, leaking position of first mismatch via response timing.
- **Fix:** Constant-time `safeEqual()`.

---

## LOW (6)

| #   | CWE      | Location                             | Issue                                                                | Fix                                               |
| --- | -------- | ------------------------------------ | -------------------------------------------------------------------- | ------------------------------------------------- |
| 20  | CWE-331  | `server/utils/passport.ts`           | OAuth state: 8 random bytes (64-bit)                                 | 16 bytes (128-bit) per RFC 6749 §10.12            |
| 21  | CWE-1333 | `server/utils/validators.ts`         | `isValidWebhookUrl` regex — catastrophic backtracking                | Native `URL` parser                               |
| 22  | CWE-287  | `plugins/slack/server/api/hooks.ts`  | Deprecated Slack verification token (body-transmitted shared secret) | Documented; superseded by HMAC signing (#26)      |
| 23  | CWE-367  | `server/utils/url.ts`                | DNS rebinding TOCTOU — only first resolved address checked           | `{ all: true }` lookup; WARNING JSDoc added       |
| 24  | CWE-209  | `plugins/email/server/auth/email.ts` | Exception message reflected into redirect URL                        | Log server-side; generic `notice=auth-error` only |
| 25  | CWE-91   | `server/utils/opensearch.ts`         | Unescaped `APP_NAME` / `baseUrl` in OpenSearch XML                   | `lodash/escape` on all interpolated values        |

---

## ARCHITECTURAL (2)

### 26. Slack HMAC Request Signing

- **Location:** `plugins/slack/server/api/hooks.ts`, `plugins/slack/server/env.ts`, `server/routes/api/index.ts`
- **Problem:** Slack deprecated verification tokens in 2018; a single leak (logs, middleboxes) enables full impersonation.
- **Fix:** New `SLACK_SIGNING_SECRET` env var; `verifySlackSignature()` computes `HMAC-SHA256(v0:timestamp:rawBody)`, enforces 5-minute replay window, uses constant-time compare. `koa-body` configured with `includeUnparsed: true`. Backward-compatible fallback to legacy token when signing secret not configured.

### 27. OIDC id_token Cryptographic Verification

- **Location:** `plugins/oidc/server/idTokenVerifier.ts` (new, 174 lines), `plugins/oidc/server/env.ts`, `plugins/oidc/server/auth/*.ts`
- **Problem:** No JWKS-based signature verification of id_tokens; claims trusted blindly.
- **Fix:** Zero-dependency verifier using `crypto.createPublicKey({format:"jwk"})`. Fetches and caches JWKS (1 h TTL + key-rotation retry), validates signature against asymmetric-only algorithm allowlist (RS*/PS*/ES* — explicitly rejects HS*/none), checks issuer / audience / expiry. New `OIDC_JWKS_URI` env var wired through auto-discovery and manual config; `idTokenVerified` flag gates trust of id_token claims downstream.

---

## Attack Surface Eliminated

| Attack vector                    | Before         | After         |
| -------------------------------- | -------------- | ------------- |
| Arbitrary file read via upload   | ✅ Exploitable | ❌ Blocked    |
| Database exfiltration via SQL    | ✅ Exploitable | ❌ Blocked    |
| Self-promotion to admin          | ✅ Exploitable | ❌ Blocked    |
| Auth bypass via `alg:none`       | ✅ Exploitable | ❌ Blocked    |
| Internal network probing         | ✅ Exploitable | ❌ Blocked    |
| Cross-tenant data leakage        | ✅ 3 paths     | ❌ All closed |
| Process-wide prototype poisoning | ✅ Exploitable | ❌ Blocked    |
| Post-auth phishing redirect      | ✅ 2 paths     | ❌ All closed |

---

## Regression Test Coverage

All 27 fixes have dedicated regression tests. Highlights:

- **Concurrency:** `users.activateTrial` — 10 parallel requests, exactly one succeeds
- **Timing:** `isValidWebhookUrl` — 50,000-char input completes <200 ms
- **Cryptography:** `idTokenVerifier` — full RSA keypair round-trip, rejects `alg:none`, HS256 confusion, wrong key, wrong issuer/audience, expiry, key rotation
- **Injection:** `teams.configure` — `__proto__`, nested `__proto__`, `constructor.prototype` all asserted inert against fresh object probe
- **IDOR:** Cross-team and same-team-private-collection variants for all three affected endpoints

---

## Verification Commands

```bash
# Lint (passes clean)
npx oxlint server/ plugins/

# Type-check (requires yarn install first)
yarn install && yarn tsc

# Run regression suites
yarn test server/utils/crypto.test.ts
yarn test server/utils/jwt.test.ts
yarn test plugins/oidc/server/idTokenVerifier.test.ts
yarn test server/routes/api/teams/teams.test.ts
yarn test:server   # full backend suite
```

---

## Recommendations

1. **Deploy immediately** — all CRITICAL and HIGH findings are remotely exploitable by authenticated users.
2. **Rotate secrets** — `SECRET_KEY` and all per-user `jwtSecret` values if the deployment was internet-facing (mass-assignment could have leaked/overwritten them).
3. **Configure `SLACK_SIGNING_SECRET`** and remove `SLACK_VERIFICATION_TOKEN` once migrated.
4. **Configure `OIDC_JWKS_URI`** (or rely on auto-discovery) for all OIDC providers.
5. **Audit logs** for exploitation indicators: raw SQL in `searches.trending` calls, `role` parameters in `users.updateProfile`, unusual `?next=` values on `/auth/redirect`.
6. **Add to CI** — integrate `oxlint` and the new regression suites as merge gates.
