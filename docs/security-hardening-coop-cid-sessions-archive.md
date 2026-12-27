# Security hardening: cooperative roles, CIDs, session revocation and trade archives

This note documents the operational impact of issues #818–#821.

## #818 Cooperative role changes and invitations

- `CooperativeService.inviteMember` and `CooperativeService.changeMemberRole`
  now enforce the same admin check as the HTTP middleware. A caller needs a
  persisted `ADMIN` row, a global-admin allowlist entry, or the legacy pilot
  admin allowlist only when no persisted membership row exists. Non-admins fail
  closed with `403`.
- Role values are validated in the service layer (`MEMBER` or `ADMIN` only),
  so direct service callers cannot write an arbitrary role.
- The last-admin demotion guard remains. Invitations still bind to the exact
  target wallet and cooperative, and the invited role is re-validated on accept.
- Operations: cooperative admins no longer need anything new. Requests from a
  non-admin member to invite or change roles now fail with `403` instead of
  reaching persistence. Audit log lines record `cooperativeId` and role but no
  wallet addresses.

## #819 Externally supplied content identifiers

- New `backend/src/lib/ipfsCid.ts` validates canonical CIDv0/CIDv1 encodings
  before any database lookup or gateway request. Path separators, query or
  fragment delimiters, userinfo, percent-escapes, whitespace, control bytes and
  over-long values are rejected.
- `GET /evidence/:cid/stream` now returns `400` for malformed CIDs before
  authorization or retrieval. `EvidenceService.authorizeEvidenceAccess` also
  rejects malformed CIDs before querying `TradeEvidence`.
- Operations: valid CIDs keep working unchanged. A malformed CID now returns
  `400` instead of a later `404`/`502`. Monitor for spikes in `400` responses
  as a sign of probing.

## #820 Revoke active sessions after a participant credential compromise

- `AuthService.revokeAllSessions` bumps the wallet token generation and clears
  any registered device-bound admin session entries (best effort; the token
  version bump is authoritative).
- `POST /auth/sessions/revoke-all` lets an authenticated participant
  immediately revoke all sessions for their own wallet. The existing admin
  endpoint `POST /api/admin/sessions/revoke-all` uses the same method and keeps
  its `AdminActionAudit` record.
- `AuthService.refreshToken` now checks the token generation too, so a token
  issued before a compromise cannot be refreshed into a fresh session.
- Failure to read or write revocation state fails closed (`503`), and responses
  do not include dependency details.
- Operations: after a reported compromise, call the admin endpoint (or have the
  participant call the self-service endpoint), then ask them to sign in again.
  Existing tokens are rejected as soon as the token-version bump commits.

## #821 Audit and scope participant trade-archive downloads

- `GET /trades/export` continues to scope every format (JSON, CSV, PDF) to
  trades where the authenticated caller is buyer or seller only, using the
  normalized wallet address. No query parameter widens that scope.
- Each successful download writes a `TRADE_ARCHIVE_DOWNLOAD` record to
  `AdminActionAudit` when the delegate is available and always emits a
  structured `audit: true` log line (`TRADE_ARCHIVE_DOWNLOADED`) with a hashed
  actor identifier, format and row count. Wallet addresses, counterparties and
  filters that could identify another user are not logged.
- Audit persistence is fail-closed: if the audit write fails, the download is
  not served (`500`). Responses set `Cache-Control: no-store` and
  `X-Content-Type-Options: nosniff`.
- Operations: archive downloads now produce an auditable trail visible in the
  admin audit table. Investigate repeated downloads or audit-write failures.
