# Security hardening: CSP, mobile production endpoints, analytics identifiers, and evidence upload quotas

Closes #814
Closes #815
Closes #816
Closes #817

## Summary

This PR implements four security controls for the Amana platform. Each control fails closed at its relevant boundary, adds regression tests for allowed, denied, and edge-case requests, and documents operational impact. No wallet addresses, trade IDs, secrets, or unnecessary personal data are written to the affected logs or error responses.

## #814 — Enforce a restrictive Content-Security-Policy for frontend routes

- `frontend/src/middleware.ts`
  - Enforces `Content-Security-Policy` by default (fail-closed). Report-only mode now requires an explicit `CSP_REPORT_ONLY=true`; legacy `CSP_ENFORCE=false` cannot disable enforcement.
  - Tightened policy: removes broad `https:` from `script-src`, keeps per-request nonces plus `'strict-dynamic'`, adds `script-src-attr 'none'`, `worker-src 'self'`, `manifest-src 'self'`, and restricts images/fonts/media to self/data/blob where needed.
  - Validates `connect-src` origins from API/RPC configuration and rejects malformed or credentialed values.
  - Validates `WALLET_FRAME_ALLOWLIST` entries as bare HTTP(S) origins; rejects paths, queries, fragments, credentials, wildcards, and non-HTTPS origins in production.
  - Sends the CSP header on the request as well as the response so Next.js applies the nonce to generated scripts.
- `frontend/src/app/layout.tsx` attaches the per-request nonce to the inline theme bootstrap script.
- `frontend/src/app/api/csp-report/route.ts` logs only an allowlist of violation fields (directive, disposition, sanitized blocked/document URIs, status code). It drops the original policy/nonce, referrer, script sample, query strings, fragments, and identifier-shaped path segments.
- Docs: `frontend/docs/content-security-policy.md`, `frontend/README.md`.
- Tests: `frontend/src/__tests__/middleware.csp.test.ts`, updated `frontend/src/app/api/csp-report/__tests__/route.test.ts`.

## #815 — Prevent production mobile builds from embedding testnet endpoints

- `mobile/src/constants/stellarNetwork.ts`
  - Detects production via `NODE_ENV=production`, `EAS_BUILD_PROFILE=production|prod`, `APP_ENV`/`EXPO_PUBLIC_APP_ENV=production`, or `__DEV__ === false`.
  - Production resolution fails closed unless `EXPO_PUBLIC_STELLAR_NETWORK` is `public` or the public Stellar passphrase.
  - Rejects testnet passphrases, testnet RPC/API URLs (host or path), plain HTTP, credentials in URLs, malformed values, localhost, private address space, and single-label hosts in production.
  - Error messages name the invalid variable but never echo its value.
- `mobile/src/constants/stellar.ts` uses the shared resolver; testnet remains the development default only.
- `mobile/app.config.ts` runs the production check before app config/bundle generation.
- Docs: `mobile/docs/production-build-security.md`, `mobile/README.md`.
- Tests: `mobile/src/constants/stellarNetwork.test.ts`, `mobile/src/constants/appConfig.test.ts`.

## #816 — Remove wallet and trade identifiers from analytics payloads

- `frontend/src/lib/analytics.ts`
  - Redacts keys in any casing/separator style for wallet, address, peer, user/account, public key, trade ID/hash/reference/signature, transaction hash, escrow/order ID, and related sensitive fields.
  - Redacts embedded Stellar (`G...`/`S...`), Ethereum-style, email, IP, and UUID identifier patterns in values, arrays, and nested objects.
  - Sanitizes `api_failure.endpoint` by stripping query strings/fragments and replacing numeric, UUID, wallet, or opaque identifier path segments with `:id`.
  - Updated the second legacy analytics service path to use the same scrubbing logic.
- `backend/src/services/analytics.service.ts`
  - Analytics events no longer include `userId` or `tradeId` in logged or persisted payloads (arguments remain accepted for call-site compatibility).
  - Metadata is sanitized recursively; sensitive keys and identifier-shaped values are redacted before logging or persistence.
- Docs: `docs/METRICS.md`.
- Tests: `frontend/src/lib/__tests__/analytics.test.ts`, `backend/src/services/__tests__/analytics.service.test.ts`.

## #817 — Cap evidence uploads by account and cooperative

- `backend/src/services/evidence.service.ts`
  - Before scanning or pinning to IPFS, counts successful uploads in a rolling window (`EVIDENCE_UPLOAD_QUOTA_WINDOW_MS`, default 24h) per authenticated account (`EVIDENCE_ACCOUNT_UPLOAD_LIMIT`, default 50) and per cooperative the wallet belongs to through `COOPERATIVE_MEMBERS`/`COOPERATIVE_ADMINS` (`EVIDENCE_COOPERATIVE_UPLOAD_LIMIT`, default 200).
  - Fails with `EvidenceUploadQuotaExceededError` (`429`) at the cap and `EvidenceUploadQuotaUnavailableError` (`503`) if the count cannot be read (fail-closed).
  - Logs contain only scope/limit/window, never wallet addresses or cooperative IDs.
  - Also restores/uses filename sanitization before IPFS upload, logging, and DB persistence (strips path components, HTML tags, control characters, and injection punctuation; caps at 255 chars).
- `backend/src/routes/evidence.routes.ts` maps quota errors to `429` (with `RATE_LIMIT_EXCEEDED` code and scope/limit/window details) and `503` without leaking identifiers.
- `backend/src/lib/cooperativeAccess.ts` adds helpers to resolve a wallet's cooperatives and all member wallets for a cooperative.
- `backend/src/config/env.ts` and env examples add validated quota settings.
- Docs: `docs/api/evidence.md`, `backend/.env.example`, `backend/.env.staging.example`, `backend/.env.production.example`.
- Tests: `backend/src/__tests__/evidence.upload.quota.test.ts`; updated evidence test mocks for the new counter.

## Verification

Focused suites run locally and passing:

- Frontend:
  - `src/__tests__/middleware.csp.test.ts`
  - `src/app/api/csp-report/__tests__/route.test.ts`
  - `src/lib/__tests__/analytics.test.ts`
  - `src/__tests__/api-client.test.ts`
  - `src/lib/wallet/__tests__/state-machine.test.ts`
  - `src/hooks/__tests__`
- Backend:
  - `src/services/__tests__/analytics.service.test.ts`
  - `src/__tests__/evidence.upload.quota.test.ts`
  - `src/__tests__/evidence.upload.rate-limit.test.ts`
  - `src/__tests__/evidence.routes.test.ts`
  - `src/__tests__/evidence.service.test.ts`
  - `src/__tests__/evidence.access.test.ts`
  - `src/__tests__/evidence.manifest.integration.test.ts`
  - `src/__tests__/env.config.test.ts`
  - `src/__tests__/cooperative.access.test.ts`
  - `src/__tests__/logRedaction.test.ts`
- Mobile:
  - `src/constants/stellarNetwork.test.ts`
  - `src/constants/appConfig.test.ts`
  - `src/services/freighterSigner.test.ts`

Full-suite runs also showed pre-existing unrelated failures (frontend: GlobalSearch/TradeDetailPage/VaultPage/tradesSearch/stub collection plus a `vault/page.tsx` JSX syntax error; mobile: WalletConnectScreen/VaultDashboard/CreateTradeScreen). No failures in the suites changed by this PR.
