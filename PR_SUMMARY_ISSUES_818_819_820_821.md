# security: harden cooperative authorization, CID validation, participant session revocation, and trade-archive auditing

Closes #818
Closes #819
Closes #820
Closes #821

## Summary

This PR implements four security controls for the Amana platform. Each control
fails closed at its boundary, validates input explicitly, avoids leaking
sensitive data in logs or errors, and ships with allowed, denied and edge-case
regression tests.

| Issue | Area | Change |
| --- | --- | --- |
| #818 | cooperative auth | Enforce admin authorization and role validation inside `CooperativeService` for invitations and role changes; keep route middleware and last-admin guards. |
| #819 | evidence retrieval | Validate externally supplied IPFS CIDs with a strict canonical validator before database lookup or gateway retrieval; return `400` for malformed CIDs. |
| #820 | authentication | Add participant self-service revoke-all sessions, reuse it from the admin endpoint, clear device-bound admin sessions, and reject refresh of tokens minted before revocation. |
| #821 | trade archives | Keep exports strictly scoped to the participant, write a durable audit record plus structured log, fail closed if audit write fails, and disable response caching. |

---

## #818 — Cooperative role changes and invitations

- `backend/src/services/cooperative.service.ts`
  - Added fail-closed `assertCooperativeAdmin` inside the service boundary.
    Durable membership is authoritative; the legacy pilot allowlist only
    applies when no persisted membership row exists. Global admins still pass.
  - `inviteMember` now authorizes the inviter and validates the requested role
    before any write.
  - `changeMemberRole` now takes the acting wallet, authorizes it, validates
    the target role, checks the cooperative exists, and keeps the serializable
    last-admin demotion guard.
  - `acceptInvitation` validates invitation id, target wallet and stored role
    before creating membership.
  - Added structured audit log lines for invitation creation and role changes
    without wallet addresses.
- `backend/src/routes/cooperative.routes.ts` passes the authenticated actor to
  `changeMemberRole`.
- Tests:
  - `backend/src/services/__tests__/cooperative.service.test.ts`: new denied
    non-admin invite, denied non-admin role change and invalid-role tests.
  - `backend/src/__tests__/cooperative.management.routes.test.ts`: new denied
    member route tests and invalid role-change test.
  - Existing allowed, conflict, last-admin and invitation-binding tests updated
    for the new admin check.

## #819 — Validate externally supplied content identifiers before retrieval

- New `backend/src/lib/ipfsCid.ts`:
  - Accepts canonical CIDv0 base58btc and CIDv1 multibase encodings only.
  - Rejects path traversal, slashes, query/fragment delimiters, userinfo,
    percent-escapes, whitespace, control characters, empty values and inputs
    longer than 128 characters.
- `backend/src/schemas/evidence.schemas.ts`: `streamEvidenceParamSchema`
  validates the route CID before the handler runs.
- `backend/src/services/evidence.service.ts`: `authorizeEvidenceAccess`
  rejects invalid CIDs with `EvidenceValidationError` before querying the
  database; gateway URL resolution uses the same validator.
- `backend/src/routes/evidence.routes.ts`: returns `400` for validation errors.
- Tests: new `backend/src/__tests__/ipfs.cid-validation.test.ts` covers allowed
  CIDv0/v1 values, traversal/URL-injection/whitespace/over-length denied cases,
  route `400` before DB/gateway access, and service-level rejection.

## #820 — Revoke active sessions after a participant credential compromise

- `backend/src/services/auth.service.ts`:
  - Added `revokeAllSessions` which validates the wallet, bumps the token
    version and best-effort clears device-bound admin session entries.
  - `refreshToken` now checks the token generation before issuing a new token,
    so a pre-compromise token cannot be refreshed.
- `backend/src/services/adminSession.service.ts`: added
  `revokeAllForWallet`.
- `backend/src/routes/auth.routes.ts`: added
  `POST /auth/sessions/revoke-all`, authenticated and rate-limited; returns
  `503` without internal details when revocation storage fails.
- `backend/src/routes/admin.auth.routes.ts`:
  - Admin bulk revoke now uses `AuthService.revokeAllSessions`, truncates the
    reason stored in audit, and logs errors through the redacting logger.
  - Single-session revoke uses a denylist TTL that covers long-lived tokens.
- Docs/OpenAPI: new endpoint documented in `openapi.yaml` / `openapi.json` and
  route coverage tests updated.
- Tests:
  - `backend/src/services/__tests__/auth.service.test.ts`: token-version bump
    invalidates old tokens, refresh of pre-revocation token is rejected,
    invalid wallet rejected.
  - `backend/src/services/__tests__/adminSession.service.test.ts`:
    `revokeAllForWallet` clears every session.
  - New `backend/src/__tests__/participant.session.revoke.test.ts`: auth
    required, self-revoke success, fail-closed `503` with no leaked details,
    validation status preserved.

## #821 — Audit and scope participant trade-archive downloads

- `backend/src/routes/trade.export.routes.ts`
  - Normalizes the authenticated wallet and keeps every format scoped to
    `buyerAddress` or `sellerAddress` equal to that wallet. Query filters
    cannot widen scope.
  - Every successful JSON, CSV or PDF download writes a
    `TRADE_ARCHIVE_DOWNLOAD` row to `AdminActionAudit` (fail-closed: download
    is not served if the write fails) and emits a structured
    `TRADE_ARCHIVE_DOWNLOADED` log entry with a hashed actor identifier and no
    counterparty addresses or PII.
  - Sets `Cache-Control: no-store` and `X-Content-Type-Options: nosniff` on
    archive responses.
- Tests: new `backend/src/__tests__/trade.export.security.test.ts` covers
  unauthenticated denial, buyer/seller scoping predicate, non-participant PDF
  denial, audit record creation, and fail-closed behavior when auditing fails.

## Operational impact

See `docs/security-hardening-coop-cid-sessions-archive.md` for monitoring and
incident-response guidance:
- non-admin cooperative invite/role-change requests now receive `403`;
- malformed evidence CIDs return `400` before any lookup/fetch;
- participants can self-revoke all sessions, and admins can revoke any
  participant; old tokens cannot be refreshed after revocation;
- archive downloads are auditable and fail closed if audit persistence fails.

## Validation

Focused backend suites run with `--coverage=false`:

```bash
cd backend
npx jest --config jest.config.js --runInBand --coverage=false \
  src/__tests__/cooperative.management.routes.test.ts \
  src/__tests__/cooperative.middleware.test.ts \
  src/services/__tests__/cooperative.service.test.ts \
  src/__tests__/ipfs.cid-validation.test.ts \
  src/__tests__/evidence.access.test.ts \
  src/__tests__/participant.session.revoke.test.ts \
  src/services/__tests__/auth.service.test.ts \
  src/services/__tests__/adminSession.service.test.ts \
  src/__tests__/trade.export.routes.test.ts \
  src/__tests__/trade.export.security.test.ts
```

All of the above pass. `pnpm build` reports only pre-existing TypeScript errors
in `src/__tests__/factories/mockFactories.ts`; no errors are reported in the
files changed by this PR. Pre-existing OpenAPI doc drift in the repository
(`/trades/export` and related sections) was already failing before this change.
