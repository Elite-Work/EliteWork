# Least-Privilege Access for Pilot Administrators

Who may do what during the cooperative pilot, how to grant and remove that
access, and how to diagnose a refused request. Use it together with the
[pilot launch runbook](./runbooks/pilot-launch.md) and
[admin operations](./admin-operations.md).

## The rule

Give each person the lowest role below that covers their task. A cooperative's
own administrator is a **cooperative admin**, never a global admin.

`ADMIN_STELLAR_PUBKEYS` is a single tier. A wallet on it gets **every** global
admin and mediator action in this document, including releasing funds and
withdrawing from the treasury. The backend cannot grant only some of them.

## Roles

| Role | Granted by | Scope |
| --- | --- | --- |
| Trade party | Being the trade's buyer or seller | Own trades only |
| Cooperative member | `COOPERATIVE_MEMBERS` (`coop-id:wallet`) | Read the trades of that cooperative |
| Cooperative admin | `COOPERATIVE_ADMINS` (`coop-id:wallet`) | Read the trades of that cooperative |
| Global admin / mediator | `ADMIN_STELLAR_PUBKEYS` (wallet) | Everything in this document |

Roles are looked up from the environment on each request. They are not stored
in the JWT. Submitting `POST /cooperatives/pilot-register` grants no role: an
operator must still add the wallet to an allowlist.

The server signing key, `ADMIN_SECRET_KEY`, is a deployment secret, not a role.
No pilot administrator needs it. See the
[rotation policy](./admin-secret-rotation.md).

## Choosing a role

| Task | Lowest role |
| --- | --- |
| View one cooperative's trades (`GET /cooperatives/:id/trades`) | Cooperative member or cooperative admin |
| Upload evidence for a trade (`POST /evidence/video`) | Trade party |
| View or stream evidence for a trade | Trade party; mediator for anyone else |
| List disputes for review and change a dispute's status | Global admin / mediator |
| Release funds on a trade as someone other than its buyer | Global admin / mediator |
| Withdraw from the treasury (`POST /treasury/withdraw`) | Global admin / mediator |
| Create, edit or remove dispute categories | Global admin / mediator |
| Pause or resume the pilot through a feature flag | Global admin / mediator |
| Any admin endpoint listed below | Global admin / mediator |

## Admin endpoints

All of these need a global admin wallet and return `404` unless
`ADMIN_ROUTES_ENABLED=true`. "Audit record" is the `AdminActionAudit` action
written by the endpoint. "None" means the action must be traced through the
request logs instead.

| Endpoint | Purpose | Audit record |
| --- | --- | --- |
| `GET /api/admin/audit` | Read the admin audit log | Read-only |
| `GET /api/admin/audit/verify` | Verify the audit chain | Read-only |
| `GET /api/admin/csrf-token` | Issue a CSRF token | None |
| `GET /api/admin/auth/claims` | Show the caller's own token claims | Read-only |
| `POST /api/admin/auth/step-up` | Bind the caller's session to a device | None |
| `GET /api/admin/sessions` | List the caller's own sessions | Read-only |
| `POST /api/admin/sessions/revoke` | Revoke one session or device | None |
| `POST /api/admin/sessions/revoke-all` | Revoke every session of any wallet | `REVOKE_ALL_SESSIONS` |
| `GET /api/admin/features` | List feature flags | Read-only |
| `PATCH /api/admin/features/:name` | Change a feature flag | `UPDATE_FEATURE_FLAG` |
| `POST /api/admin/contract/mediators` | Build an unsigned add-mediator transaction | `ADD_MEDIATOR` |
| `DELETE /api/admin/contract/mediators/:address` | Build an unsigned remove-mediator transaction | `REMOVE_MEDIATOR` |
| `PATCH /api/admin/contract/fee` | Build an unsigned fee change transaction | `UPDATE_FEE_BPS` |
| `POST /api/admin/trades/batch/status` | Change many trade statuses | `TRADE_BATCH_STATUS_UPDATE` |
| `GET /api/admin/payouts/pending` | List unresolved payouts | Read-only |
| `GET /api/admin/payouts/rejections` | List rejected settlement attempts | Read-only |
| `POST /api/admin/payouts/reconcile` | Resolve payouts against the chain | None |
| `GET /api/admin/streams` | List streams | Read-only |
| `GET /api/admin/streams/:id` | Read one stream | Read-only |
| `POST /api/admin/streams/:id/clawback/preview` | Preview a clawback | None |
| `POST /api/admin/streams/:id/suspend` | Suspend a stream | None |
| `POST /api/admin/streams/:id/resume` | Resume a stream | None |
| `POST /api/admin/streams/:id/terminate` | Terminate a stream | `STREAM_TERMINATE` |
| `POST /api/admin/streams/:id/lock` | Lock a stream | `STREAM_LOCK` |
| `POST /api/admin/streams/:id/unlock` | Unlock a stream | `STREAM_UNLOCK` |
| `POST /api/admin/streams/:id/reconcile` | Compare a stream with its records | None |
| `GET /api/admin/dlq` | Summarise failed jobs | Read-only |
| `GET /api/admin/dlq/:queue` | List failed jobs in a queue | Read-only |
| `GET /api/admin/dlq/:queue/depth` | Count failed jobs in a queue | Read-only |
| `POST /api/admin/dlq/:queue/:jobId/replay` | Run a failed job again | None |
| `GET /admin/outbox/health` | Check the event outbox | Read-only |
| `GET /admin/outbox/gaps` | Report outbox gaps | Read-only |
| `GET /admin/outbox/stats` | Outbox statistics | Read-only |
| `POST /admin/outbox/replay` | Replay outbox events | None |

`POST /treasury/withdraw` writes `TREASURY_WITHDRAW`. It is served by the public
API, so `ADMIN_ROUTES_ENABLED=false` does **not** switch it off. The same is
true of the dispute, dispute category and fund release actions above. Removing
the wallet from `ADMIN_STELLAR_PUBKEYS` is the only way to block them.

## Granting access

1. Record who needs access, the task, the lowest role from
   [Choosing a role](#choosing-a-role), who approved it and when it ends.
2. For a global admin, get a second person's approval and use a dedicated
   wallet, not one that trades on the platform.
3. Add the wallet to one allowlist:

   ```bash
   # Read access to a single cooperative
   COOPERATIVE_ADMINS=kebbi-coop:GABC...

   # Global admin / mediator
   ADMIN_STELLAR_PUBKEYS=GDEF...,GHIJ...
   ```

4. Redeploy or restart the backend.
5. Verify both sides of the grant:
   - A cooperative admin gets `200` from `GET /cooperatives/<their id>/trades`
     and `403` from `GET /cooperatives/<another id>/trades` and
     `GET /api/admin/auth/claims`.
   - A global admin gets `200` from `GET /api/admin/auth/claims`.

## Removing access

Remove access when the task ends, the person leaves or the wallet may be
compromised.

1. Remove the wallet from **every** allowlist and redeploy or restart.
2. As another global admin, call `POST /api/admin/sessions/revoke-all` with
   `{ "walletAddress": "G..." }`.
3. Confirm the wallet gets `401` with its old token and `403` after signing in
   again.
4. If the wallet was also a mediator on the contract, remove it there too. The
   environment allowlist does not control on-chain roles.
5. For a suspected compromise, review that wallet's entries in
   `GET /api/admin/audit` and follow
   [incident response](./runbooks/incident-response.md).

## Regular review

Before launch, and monthly during the pilot:

- [ ] Every wallet in `ADMIN_STELLAR_PUBKEYS` has a named owner and a current
      need for global access.
- [ ] No cooperative's own administrator is in `ADMIN_STELLAR_PUBKEYS`.
- [ ] Every `COOPERATIVE_ADMINS` and `COOPERATIVE_MEMBERS` entry has the right
      cooperative id.
- [ ] `ADMIN_ROUTES_ENABLED` is `true` only where the admin endpoints are used.
- [ ] Admin endpoints are reachable only as described in
      [admin network isolation](./admin-network-isolation.md).
- [ ] Entries in `GET /api/admin/audit` match approved work.

## Diagnosing a refused request

| Response | Likely cause | What to do |
| --- | --- | --- |
| `401` | Missing, expired or revoked token | Sign in again |
| `401` with `ADMIN_BINDING_REQUIRED` or `ADMIN_CONTEXT_MISMATCH` | The admin session is not bound to this device | Complete `POST /api/admin/auth/step-up` |
| `403` `Forbidden: admin access required` | The wallet is not in `ADMIN_STELLAR_PUBKEYS` | Expected for a cooperative admin. Otherwise check for a typo and that the backend restarted |
| `403` `Forbidden: cooperative member access required` | The wallet is not listed for that cooperative | Check the `coop-id:wallet` pair; an entry without a colon is ignored |
| `404` `Admin routes are not enabled in this environment` | `ADMIN_ROUTES_ENABLED` is not `true` | Enable it only if this environment needs admin endpoints |
| `429` | Rate limit or admin quota reached | Wait for `retryAfterSeconds` |

Do not fix a `403` by moving someone to a higher role. Confirm the task needs
that role first.

## Keeping this page accurate

`scripts/__tests__/pilot-admin-least-privilege-doc.test.mjs` fails when an admin
endpoint mounted in `backend/src/app.ts` is missing here, when this page lists
one that no longer exists, or when a documented variable is no longer used.
