# security: evidence link binding, admin PII audit, auth challenge binding, webhook egress policy

Closes #810
Closes #811
Closes #812
Closes #813

## Summary

This change implements four related security controls for the Amana platform,
each with allow/deny/edge-case regression tests and fail-closed behavior at the
relevant boundary.

| Issue | Area | Security control |
| --- | --- | --- |
| #810 | Evidence downloads | Signed links bound to the requesting participant with a short expiry and verification helper |
| #811 | Admin PII access | Required reason code plus durable `AdminActionAudit` row before participant PII is accessed |
| #812 | Wallet auth | One-time challenge bound to a random nonce and the active Stellar network |
| #813 | Webhooks | Fail-closed outbound egress allowlist, private-host blocking, no redirects, safe logs |

---

## #810 — Restrict evidence-download links by participant and short expiry

### What changed

- `IPFSService.getSignedFileUrl(cid, ttlSeconds?, participant?)` now includes
  the normalized participant address in the HMAC-signed payload and emits
  `participant` as a URL parameter alongside `expires` and `signature`.
- Link lifetime is hard-capped at 15 minutes
  (`MAX_EVIDENCE_DOWNLOAD_TTL_SECONDS = 900`); default remains
  `IPFS_URL_TTL_SECONDS` (300).
- Added `IPFSService.verifySignedFileUrl(url, expectedParticipant?, nowMs?)`
  which fails closed on malformed/missing fields, expired links, tampered
  signatures, and participant mismatch.
- `EvidenceService.getEvidenceByTradeId` and `uploadVideoEvidence` now issue
  participant-bound signed links instead of public gateway URLs.
- `TradeEvidenceListService` passes the authenticated caller into
  `getSignedFileUrl`, so every listed video download link is bound to that
  caller. Retention-expired records still return no link.
- Removed duplicated IP-safety helpers into `lib/networkSafety.ts` (shared with
  webhook egress validation).

### Files

- `backend/src/services/ipfs.service.ts`
- `backend/src/services/evidence.service.ts`
- `backend/src/services/trade.evidence.service.ts`
- `backend/src/lib/networkSafety.ts`
- `backend/src/__tests__/security.evidence-links.test.ts`
- `backend/src/__tests__/trade.evidence.service.test.ts`
- `docs/api/evidence.md`

### Tests

- Allowed: buyer receives a signed link that verifies for buyer.
- Denied: link fails verification for another participant, tampered expiry,
  stranger trade access, and retention-expired evidence.
- Edge: requested TTL longer than cap is clamped; participant case is
  normalized.

---

## #811 — Audit administrator access to participant PII with a reason code

### What changed

- Added `ADMIN_PII_ACCESS` audit action and extended `ADMIN_REASON_CODES` with
  `PII_ACCESS`, `PII_EXPORT`, and `PII_ERASURE`.
- Added `lib/adminPiiAudit.ts`:
  - Extracts `reasonCode` from body, query, or `X-Admin-Reason-Code` header.
  - Validates it against known reason codes and fails closed with a safe `400`.
  - Writes `AdminActionAudit` with action `ADMIN_PII_ACCESS`, actor, target
    reference, and `{ operation, reasonCode }` note before the operation runs.
  - If the audit write fails, returns `500` and does not call the PII service.
  - Structured logs include a hashed target reference, never raw participant
    PII or exported data.
- Applied to both administrator privacy routes:
  - `GET /admin/privacy/users/:walletAddress/export`
  - `DELETE /admin/privacy/users/:walletAddress`

### Files

- `backend/src/lib/adminPiiAudit.ts`
- `backend/src/lib/adminReason.ts`
- `backend/src/routes/privacy.routes.ts`
- `backend/src/__tests__/privacy.routes.test.ts`
- `docs/api/admin.md`

### Tests

- Allowed: valid header/query reason code, audit row written with reason code
  and operation.
- Denied: missing/invalid reason code returns `400` before service access;
  non-admin still `403`; unauthenticated `401`.
- Edge: audit storage failure returns `500`, does not return PII, and logs omit
  the raw participant identifier.

### Operational impact

- Operators must supply a reason code on administrator PII export/erase calls.
- `AdminActionAudit` gains `ADMIN_PII_ACCESS` rows for compliance review.

---

## #812 — Bind wallet authentication challenges to one-time nonce and network

### What changed

- `AuthService.generateChallenge` now produces:
  - a cryptographically random 32-byte base64url nonce,
  - a network value from `STELLAR_NETWORK` (normalized to `mainnet`/`testnet`),
  - a canonical challenge string containing wallet, network, and nonce.
- `POST /auth/challenge` returns `{ challenge, nonce, network }`.
- `AuthService.verifySignatureAndIssueJWT`:
  - Parses and requires the bound challenge format; plain/legacy values fail
    closed.
  - Rejects wallet, network, or nonce mismatches.
  - Compares the stored network with the currently active server network.
  - Consumes the challenge atomically with `GETDEL` when available; the
    fallback deletes immediately after read so even failed attempts cannot
    replay.
- `POST /auth/verify` optionally accepts `nonce` and `network`; when supplied
  they must match the stored challenge (existing clients that send only
  `walletAddress` + `signedChallenge` remain compatible because the signed
  challenge itself carries the binding).

### Files

- `backend/src/services/auth.service.ts`
- `backend/src/routes/auth.routes.ts`
- `backend/src/services/__tests__/auth.service.test.ts`
- `backend/src/services/__tests__/auth.challenge-verify.service.test.ts`
- `backend/src/__tests__/security.auth-challenge.test.ts`
- `docs/api/overview.md`

### Tests

- Allowed: matching nonce/network/challenge succeeds and issues a JWT.
- Denied: wrong nonce, wrong declared network, challenge generated on another
  network, replay after success, and unbound plain challenge values.
- Edge: unique nonce per challenge; challenge is consumed on failed attempts.

### Operational impact

- Changing `STELLAR_NETWORK` invalidates outstanding challenges (they expire in
  5 minutes anyway).
- Clients that already sign the returned challenge string need no change.

---

## #813 — Validate webhook callback destinations against approved egress policy

### What changed

- Added `lib/webhookEgressPolicy.ts` with `validateWebhookDestination` and
  `webhookLogHost`:
  - Requires HTTPS on port 443.
  - Rejects embedded credentials, invalid URLs, private/reserved IP literals
    (including IPv4-mapped IPv6, ULA, link-local/metadata, decimal/hex
    loopback), localhost/internal/single-label hostnames.
  - Requires the host to match `WEBHOOK_EGRESS_ALLOWLIST`
    (comma-separated exact hosts or `*.example.com` / `.example.com` subdomain
    patterns). Empty allowlist approves no destination.
  - Fail-closed.
- `POST /webhooks` validates the URL before creating a subscription and returns
  `400 WEBHOOK_DESTINATION_NOT_ALLOWED` with a bounded reason code; no URL is
  echoed in the error.
- `WebhookService.dispatch` validates every target again at delivery time,
  skips disallowed targets without any HTTP request, sets `redirect: "manual"`
  so 3xx cannot escape the allowlist, and logs only `webhookHost` plus reason
  codes — never full URLs, query strings, or secrets.
- Added `WEBHOOK_EGRESS_ALLOWLIST` to env schema and `.env` examples.

### Files

- `backend/src/lib/webhookEgressPolicy.ts`
- `backend/src/lib/networkSafety.ts`
- `backend/src/routes/webhooks.routes.ts`
- `backend/src/services/webhook.service.ts`
- `backend/src/config/env.ts`
- `backend/.env.example`, `.env.staging.example`
- `backend/src/__tests__/security.webhook-egress.test.ts`
- `backend/src/__tests__/webhooks.routes.test.ts`
- `backend/src/services/__tests__/webhook.service.test.ts`
- `backend/src/services/__tests__/webhook.retry.test.ts`
- `docs/api/webhooks.md`

### Tests

- Allowed: exact allowlisted host, wildcard subdomain, trailing-dot FQDN whose
  normalized host matches.
- Denied: missing allowlist, non-allowlisted host/suffix spoof, HTTP/file,
  credentials, non-443 port, localhost/internal/single-label, private IPv4,
  cloud metadata, IPv6 loopback/ULA, decimal loopback, invalid URL.
- Edge: delivery-time blocked target performs zero fetches and logs no URL
  token/path; redirects are disabled; registration rejected before DB write.

### Operational impact

- Deployments must set `WEBHOOK_EGRESS_ALLOWLIST` for outbound webhook
  delivery. Empty means fail-closed (no deliveries and no registrations).
- Webhook receivers must use HTTPS on port 443 and must not rely on redirects;
  return 2xx directly.

---

## Verification

Focused tests run from `backend/`:

```
npx jest --config jest.config.js --runInBand --coverage=false \
  src/__tests__/security.evidence-links.test.ts \
  src/__tests__/security.auth-challenge.test.ts \
  src/__tests__/security.webhook-egress.test.ts \
  src/__tests__/privacy.routes.test.ts \
  src/__tests__/webhooks.routes.test.ts \
  src/__tests__/trade.evidence.service.test.ts \
  src/services/__tests__/webhook.service.test.ts \
  src/services/__tests__/webhook.retry.test.ts \
  src/services/__tests__/auth.service.test.ts \
  src/services/__tests__/auth.challenge-verify.service.test.ts \
  src/__tests__/auth.routes.test.ts \
  src/__tests__/auth.e2e.test.ts \
  src/__tests__/evidence.access.test.ts \
  src/__tests__/env.config.test.ts \
  src/__tests__/manifest.routes.test.ts \
  src/__tests__/manifest.service.test.ts
```
