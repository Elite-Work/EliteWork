# Cooperative Roles, Invitation Lifecycle, and API Permissions

This guide documents how cooperative access works in Amana today — the role
model, the end-to-end onboarding and membership lifecycle (including how the
current operator-managed pilot flow maps to the planned database invitation
model), the complete API permission matrix, endpoint contracts, and failure
recovery.

## Architecture and current implementation status

Cooperatives in Amana are **off-chain organizational metadata** — there are no
on-chain cooperative contracts or custodial/shared keys. Every farmer and
cooperative administrator signs transactions with their own Stellar wallet
(see [ADR-006](./adr/ADR-006-cooperative-account-model.md)).

- **What is implemented today (pilot model)**:
  - Role and membership lookups are driven by backend environment allowlists
    (`COOPERATIVE_ADMINS`, `COOPERATIVE_MEMBERS`, and `ADMIN_STELLAR_PUBKEYS`)
    parsed by [`cooperativeAccess.ts`](../backend/src/lib/cooperativeAccess.ts)
    and [`accessControl.ts`](../backend/src/lib/accessControl.ts).
  - Public pilot intake is handled by `POST /api/v1/cooperatives/pilot-register`
    (stored in an in-memory `Map` in
    [`cooperative.service.ts`](../backend/src/services/cooperative.service.ts)).
  - Cooperative trade oversight (`GET /api/v1/cooperatives/:id/trades`) and
    bulk trade creation (`POST /api/v1/trades/bulk`) are live on the backend,
    with web pages at `/cooperative` and `/cooperative/bulk-import`.
  - There are currently **no cooperative screens or API clients in `mobile/`**.
- **What is not implemented yet (planned post-pilot model)**:
  - There are currently **no** `Cooperative`, `CooperativeMember`, or
    `Invitation` tables in [`schema.prisma`](../backend/prisma/schema.prisma),
    and **no** self-service invitation tokens, invite emails, or
    accept/decline/expire invitation endpoints.
  - Member onboarding and role grants are performed by operators via allowlist
    configuration (the migration path to DB-backed records and managed
    invitations is outlined in
    [ADR-006](./adr/ADR-006-cooperative-account-model.md) and
    [ADR-013](./adr/ADR-013-pilot-onboarding.md)).

## Prerequisites

- **Participants & cooperative admins**: A Stellar Ed25519 wallet (`G...`) and
  a valid JWT obtained via `POST /api/v1/auth/challenge` →
  `POST /api/v1/auth/verify` (see [overview.md](./api/overview.md#authentication)).
  JWTs carry no cooperative role claims; membership is resolved server-side
  from `req.user.walletAddress` on each request.
- **Operators provisioning cooperatives**:
  - Deployment access to configure `COOPERATIVE_ADMINS` and
    `COOPERATIVE_MEMBERS` (and restart/redeploy the backend).
  - Reverse-proxy configuration with `TRUST_PROXY=true` in production so the
    IP-keyed pilot registration rate limiter reads real client IPs instead of a
    shared proxy address.
  - Global admin wallet in `ADMIN_STELLAR_PUBKEYS` (with
    `ADMIN_ROUTES_ENABLED=true`) for session revocation, feature flags, and
    audit review. See
    [pilot-admin-least-privilege.md](./pilot-admin-least-privilege.md).

## Role model

| Role | Configured by | Scope | Can mutate another user's trade? |
| :--- | :--- | :--- | :--- |
| **Unauthenticated (Public)** | None | Public endpoints (`POST /cooperatives/pilot-register`, `GET /users/:address`, `/health*`) | No |
| **Authenticated User / Trade Party** | Valid wallet JWT | Own trades (as buyer or seller), `POST /trades`, `POST /trades/bulk` (as buyer) | Own trades only |
| **Cooperative Member** | `COOPERATIVE_MEMBERS` (`coop-id:wallet`) | Read trades of that specific `coop-id` (`GET /cooperatives/:id/trades`); attribute `POST /trades/bulk` metrics to that `coop-id` | No |
| **Cooperative Admin** | `COOPERATIVE_ADMINS` (`coop-id:wallet`) | Read trades of that specific `coop-id` (`GET /cooperatives/:id/trades`); attribute `POST /trades/bulk` metrics to that `coop-id`; satisfies `requireCooperativeAdmin` guard | No |
| **Global Admin / Mediator** | `ADMIN_STELLAR_PUBKEYS` (`wallet,...`) | Superset across every `coop-id`, all `/admin/*` and `/api/admin/*` endpoints, disputes, treasury withdrawals, buyer-or-admin release, key rotation, and evidence streaming | Yes (within contract and API rules) |

### Allowlist parsing rules and subtleties

[`cooperativeAccess.ts`](../backend/src/lib/cooperativeAccess.ts) re-reads
`process.env.COOPERATIVE_ADMINS` and `process.env.COOPERATIVE_MEMBERS` on each
request:

- Format: comma-separated `coop-id:wallet` pairs, e.g.
  `kebbi-coop:GABC...,kano-coop:GDEF...`.
- Both `coop-id` and `wallet` are trimmed and lowercased.
- Splitting happens on the **first** `:`. Blank entries, entries without `:`,
  or entries with an empty `coop-id` or empty `wallet` are **silently ignored**
  (failing closed to `403`).
- **Member vs. admin distinction in current live routes**:
  - [`cooperative.routes.ts`](../backend/src/routes/cooperative.routes.ts)
    guards `GET /cooperatives/:id/trades` with `requireCooperativeMember`
    (from [`cooperative.middleware.ts`](../backend/src/middleware/cooperative.middleware.ts)),
    which allows wallets in `COOPERATIVE_MEMBERS`, `COOPERATIVE_ADMINS`, or
    `ADMIN_STELLAR_PUBKEYS`.
  - `requireCooperativeAdmin` is implemented and unit-tested in
    [`cooperative.middleware.ts`](../backend/src/middleware/cooperative.middleware.ts)
    (allowing only `COOPERATIVE_ADMINS` for that `:id` or global admins), but
    is not yet mounted on a dedicated route. (Note:
    [ADR-007](./adr/ADR-007-cooperative-admin-role.md) originally described
    restricting `GET /cooperatives/:id/trades` to cooperative admins only; the
    live route grants read access to both members and admins.)
  - **Self-visibility nuance**: `TradeService.listCooperativeTrades` filters
    trades where `buyerAddress` or `sellerAddress` is in
    `getCooperativeMembers(coopId)`. A wallet listed **only** in
    `COOPERATIVE_ADMINS` can call `GET /cooperatives/:id/trades`, but its own
    trades will not appear in the returned list unless it is also included in
    `COOPERATIVE_MEMBERS`.

## Onboarding and invitation lifecycle

Because database-backed invitation tokens have not landed yet, cooperative
onboarding and membership changes follow an operator-mediated four-stage
lifecycle:

```mermaid
flowchart LR
    A["1. Pilot Registration\nPOST /api/v1/cooperatives/pilot-register\n(public, in-memory, zero permissions)"]
    B["2. Ops Verification & Provisioning\nAdd coop-id:wallet to COOPERATIVE_ADMINS\nand/or COOPERATIVE_MEMBERS + restart"]
    C["3. Active Membership\nGET /api/v1/cooperatives/:id/trades\nPOST /api/v1/trades/bulk"]
    D["4. Offboarding / Revocation\nRemove from allowlists + restart +\nPOST /api/admin/sessions/revoke-all"]

    A --> B --> C --> D
```

### Stage 1: Pilot registration (public intake)

A cooperative organizer submits the form at `/cooperative`
([`frontend/src/app/cooperative/page.tsx`](../frontend/src/app/cooperative/page.tsx))
or calls `POST /api/v1/cooperatives/pilot-register`.

- The backend creates an in-memory `PilotCooperativeRecord` with an `id` of
  `coop-pilot-<uuid>`, lowercased `adminWallet` and `contactEmail`,
  `trialPeriod: true`, `trialDays: 90`, `trialEndsAt` (90 days from creation),
  and `status: "ACTIVE"`.
- **No roles or permissions are granted by registration.** The submitted
  `adminWallet` still receives `403` on `GET /api/v1/cooperatives/:id/trades`
  until ops provisions the allowlist.
- **No persistence or deduplication**: `CooperativeService.pilotRegistrations`
  is an in-memory `Map` wiped on process restart, and submitting the same
  wallet or email twice creates two separate records. Operators must capture
  registration details externally until the DB schema ships.

### Stage 2: Operator verification and allowlist provisioning (manual acceptance)

1. Verify the cooperative's identity and choose its canonical slug (`coop-id`,
   e.g. `kebbi-coop`).
2. Assign the lowest required role per
   [pilot-admin-least-privilege.md](./pilot-admin-least-privilege.md) (never
   put a cooperative's own administrator into `ADMIN_STELLAR_PUBKEYS`):

   ```bash
   COOPERATIVE_ADMINS=kebbi-coop:GADMIN...
   COOPERATIVE_MEMBERS=kebbi-coop:GFARMER1...,kebbi-coop:GFARMER2...
   ```

3. Restart or redeploy the backend so the environment variables take effect.
4. If gating pilot cohorts via feature flags, enable `pilot_program` for the
   cohort per [pilot-launch.md](./runbooks/pilot-launch.md).
5. Verify both positive and negative bounds:
   - `GET /api/v1/cooperatives/kebbi-coop/trades` with the provisioned wallet →
     `200`.
   - `GET /api/v1/cooperatives/other-coop/trades` with the same wallet → `403`.
   - `GET /api/admin/auth/claims` with the same wallet → `403`.

### Stage 3: Active membership and bulk onboarding

- Provisioned members and cooperative admins authenticate via the standard
  wallet challenge/verify flow and read cooperative trades via
  `GET /api/v1/cooperatives/:id/trades`.
- Cooperative organizers can batch-create 1–50 trades as buyer via
  `POST /api/v1/trades/bulk` (or `/cooperative/bulk-import` in the web UI).
- When `cooperativeId` is included in the `POST /api/v1/trades/bulk` body and
  the caller belongs to `COOPERATIVE_ADMINS` or `COOPERATIVE_MEMBERS` for that
  `cooperativeId`, the backend emits pilot cohort Prometheus metrics
  (`amana_cooperative_trades_total`, `amana_cooperative_gmv_usdc_cents`,
  `amana_bulk_import_total` in [`metrics.ts`](../backend/src/lib/metrics.ts)).
- **Trial expiry note**: `trialEndsAt` (90 days) on `PilotCooperativeRecord` is
  currently informational only — there is no automated trial-expiration job.

### Stage 4: Revocation and offboarding

1. Remove every `coop-id:wallet` entry for the departing or compromised member
   from `COOPERATIVE_ADMINS` and `COOPERATIVE_MEMBERS` (and
   `ADMIN_STELLAR_PUBKEYS` if applicable) and restart/redeploy the backend.
2. As a global admin, invalidate active tokens immediately:

   ```bash
   curl -X POST http://localhost:4000/api/admin/sessions/revoke-all \
     -H "Authorization: Bearer $ADMIN_TOKEN" \
     -H "Content-Type: application/json" \
     -d '{"walletAddress": "G...", "reason": "Removed from kebbi-coop"}'
   ```

3. Confirm the wallet gets `401` with its old token and `403` after signing in
   again.
4. If the wallet was also an on-chain mediator, remove it separately via
   `DELETE /api/admin/contract/mediators/:address`.
5. **Non-destructive guarantee**: Removing a wallet from a cooperative revokes
   cooperative-scoped visibility and metrics attribution only. The user's
   Stellar wallet, keys, and historical trades are untouched.

### Planned relational and invitation evolution (not yet applied)

Per [ADR-006](./adr/ADR-006-cooperative-account-model.md) and
[ADR-013](./adr/ADR-013-pilot-onboarding.md), moving beyond the pilot will add:

- `Cooperative` (`id`/`slug @unique`, `name`, `region`, `cohort`) and
  `CooperativeMember` (`cooperativeId`, `walletAddress` FK to `User`,
  `role: MEMBER | ADMIN`, `@@unique([cooperativeId, walletAddress])`), plus
  nullable `Trade.cooperativeId` for direct single-trade attribution.
- Managed member invitation workflows (`PENDING` → `ACCEPTED` / `DECLINED` /
  `EXPIRED` / `REVOKED`) replacing manual env-var edits while keeping the
  `getCooperativeMembers` / middleware permission interface and wallet-based
  auth unchanged.

## API permissions matrix

| Endpoint | Public | Auth user (non-party) | Trade party (buyer/seller) | Coop member (own coop) | Coop admin (own coop) | Coop member/admin (other coop) | Global admin |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `POST /api/v1/cooperatives/pilot-register` | **201** *(IP rate-limited)* | **201** | **201** | **201** | **201** | **201** | **201** |
| `GET /api/v1/cooperatives/:id/trades` | `401` | `403` | `403` *(unless listed)* | **200** | **200** | `403` | **200** |
| Future routes guarded by `requireCooperativeAdmin` | `401` | `403` | `403` | `403` | **Allow** | `403` | **Allow** |
| `POST /api/v1/trades/bulk` (trade creation) | `401` | **200** *(as buyer)* | **200** *(as buyer)* | **200** *(as buyer)* | **200** *(as buyer)* | **200** *(as buyer)* | **200** *(as buyer)* |
| `POST /api/v1/trades/bulk` pilot metrics attribution (`cooperativeId`) | N/A | Skipped | Skipped | **Recorded** | **Recorded** | Skipped | Skipped *(unless also in coop allowlist)* |
| `GET /api/v1/trades/:id`, `GET /api/v1/trades/:id/receipt` | `401` | `403` | **200** | `403` *(unless party)* | `403` *(unless party)* | `403` | **200** |
| `POST /api/v1/trades/:id/deposit`, `/confirm` | `401` | `403` | **Buyer only** | `403` *(unless buyer)* | `403` *(unless buyer)* | `403` | `403` *(unless buyer)* |
| `POST /api/v1/trades/:id/release`, `POST /api/escrow/release` | `401` | `403` | **Buyer only** | `403` *(unless buyer)* | `403` *(unless buyer)* | `403` | **200** |
| `POST /api/v1/trades/:id/dispute` | `401` | `403` | **Buyer or seller** | `403` *(unless party)* | `403` *(unless party)* | `403` | `403` *(unless party)* |
| `POST /api/v1/trades/:id/rotate-key`, `GET /api/v1/evidence/:cid/stream` | `401` | `403` | **Buyer or seller** | `403` *(unless party)* | `403` *(unless party)* | `403` | **200** |
| `/admin/*`, `/api/admin/*`, `POST /api/v1/treasury/withdraw`, dispute resolution | `401` / `404` | `403` / `404` | `403` / `404` | `403` / `404` | `403` / `404` | `403` / `404` | **Allow** *(needs `ADMIN_ROUTES_ENABLED=true` for `/admin*`)* |

## Cooperative endpoint reference

> [!NOTE]
> Cooperative routes are mounted under `/api/v1/cooperatives/*` (recommended),
> `/cooperatives/*`, and `/api/cooperatives/*`. Because `"/cooperatives"` is
> not yet listed in `PUBLIC_API_BASE_PATHS` in
> `backend/src/middleware/apiVersion.middleware.ts`, legacy root/alias requests
> do not currently emit `Deprecation`/`Sunset` headers. See
> [api-versioning.md](./api-versioning.md#known-route-coverage-exceptions-in-the-backend).

### 1. Register a pilot cooperative

`POST /api/v1/cooperatives/pilot-register` (aliases: `POST /cooperatives/pilot-register`, `POST /api/cooperatives/pilot-register`)

- **Auth**: None (public).
- **Rate limit**: Shared per-IP bucket across all aliases — default **5
  requests / hour** (`RATE_LIMIT_PILOT_REGISTER_MAX=5`,
  `RATE_LIMIT_PILOT_REGISTER_WINDOW_MS=3600000`). Validation failures (`400`)
  count toward the quota.
- **Validation** ([`cooperative.schemas.ts`](../backend/src/schemas/cooperative.schemas.ts)):
  `name` (1–100 chars), `adminWallet` (non-empty string — note: not currently
  StrKey-validated at schema time), `contactEmail` (valid email), `region`
  (non-empty string), optional `description`, optional `estimatedMembers`
  (positive integer).

```bash
curl -X POST http://localhost:4000/api/v1/cooperatives/pilot-register \
  -H "Content-Type: application/json" \
  -d '{
    "name": "Northern Farmers Alliance",
    "adminWallet": "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF",
    "contactEmail": "admin@northernfarmers.org",
    "region": "Kaduna",
    "estimatedMembers": 120,
    "description": "Regional grain cooperative"
  }'
```

**Response `201 Created`**:

```json
{
  "id": "coop-pilot-550e8400-e29b-41d4-a716-446655440000",
  "name": "Northern Farmers Alliance",
  "adminWallet": "gaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaawhf",
  "contactEmail": "admin@northernfarmers.org",
  "region": "Kaduna",
  "description": "Regional grain cooperative",
  "estimatedMembers": 120,
  "trialPeriod": true,
  "isTrialPeriod": true,
  "trialDays": 90,
  "trialEndsAt": "2027-03-19T13:28:38.000Z",
  "status": "ACTIVE",
  "createdAt": "2026-12-19T13:28:38.000Z",
  "updatedAt": "2026-12-19T13:28:38.000Z"
}
```

### 2. List trades for a cooperative

`GET /api/v1/cooperatives/:id/trades` (aliases: `GET /cooperatives/:id/trades`, `GET /api/cooperatives/:id/trades`)

- **Auth & guard**: `authMiddleware` + `requireCooperativeMember`
  (`COOPERATIVE_MEMBERS`, `COOPERATIVE_ADMINS`, or `ADMIN_STELLAR_PUBKEYS`).
- **Query parameters**:
  - `status` (optional): `PENDING_SIGNATURE`, `CREATED`, `FUNDED`, `DELIVERED`,
    `COMPLETED`, `DISPUTED`, `CANCELLED`, `EXPIRED`.
  - `page` (optional, integer ≥ 1, default `1`).
  - `limit` (optional, integer `1..100`, default `20`).
  - `sort` (optional, `<field>:<asc|desc>`, default `createdAt:desc, id:desc`;
    allowed fields: `id`, `tradeId`, `buyerAddress`, `sellerAddress`,
    `amountUsdc`, `status`, `createdAt`, `updatedAt`).

```bash
curl "http://localhost:4000/api/v1/cooperatives/kebbi-coop/trades?status=FUNDED&page=1&limit=20" \
  -H "Authorization: Bearer $TOKEN"
```

**Response `200 OK`**:

```json
{
  "cooperativeId": "kebbi-coop",
  "items": [],
  "pagination": {
    "page": 1,
    "limit": 20,
    "total": 0,
    "totalPages": 1
  }
}
```

### 3. Bulk-create trades for cooperative onboarding

`POST /api/v1/trades/bulk` (legacy alias: `POST /trades/bulk`)

- **Auth & middleware**: `authMiddleware` + `idempotencyMiddleware` (accepts
  `Idempotency-Key` header for 24-hour safe retries). Any authenticated wallet
  may call this endpoint; the caller's JWT wallet is always used as the buyer.
- **Request body**: `trades` array (**1–50 items**; each has StrKey-validated
  `sellerAddress`, positive decimal `amountUsdc`, optional `buyerLossBps` /
  `sellerLossBps` summing to `10000` with defaults `5000`/`5000`, optional
  `commodity`, optional `description`), plus optional `cooperativeId` and
  `region` (for pilot cohort metrics attribution).
- **Web UI**: `/cooperative/bulk-import`
  ([`bulk-import/page.tsx`](../frontend/src/app/cooperative/bulk-import/page.tsx))
  parses pasted CSV (`sellerAddress,amountUsdc[,buyerLossBps[,sellerLossBps]]`,
  max 50 rows via [`bulkImport.ts`](../frontend/src/lib/bulkImport.ts)). Note
  that the current web UI does **not** send `cooperativeId` or `region` yet;
  call the API directly if you need pilot cohort metrics attribution.

```bash
curl -X POST http://localhost:4000/api/v1/trades/bulk \
  -H "Authorization: Bearer $TOKEN" \
  -H "Idempotency-Key: coop-batch-2026-12-19-001" \
  -H "Content-Type: application/json" \
  -d '{
    "cooperativeId": "kebbi-coop",
    "region": "kebbi",
    "trades": [
      {
        "sellerAddress": "GBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBC4",
        "amountUsdc": "25.50",
        "buyerLossBps": 5000,
        "sellerLossBps": 5000,
        "commodity": "Maize"
      }
    ]
  }'
```

**Response `200 OK`** (always `200`, even when individual rows fail):

```json
{
  "created": [
    { "index": 0, "tradeId": "4294967297", "unsignedXdr": "AAAAAgAAAAC..." }
  ],
  "failed": []
}
```

## Verification tests

```bash
# Backend cooperative access, middleware, routes, rate limit, bulk trades, and pilot metrics
cd backend
pnpm test -- cooperative.access cooperative.middleware cooperative.routes cooperative.service pilotRegister.rate-limit trade.bulk.routes metrics.pilot
cd ..

# Frontend pilot registration unit test
cd frontend
pnpm test -- src/app/cooperative/__tests__/page.test.tsx
cd ..
```

## Failure and recovery cases

| Symptom / status | Likely cause | Recovery |
| :--- | :--- | :--- |
| `401` on `GET /api/v1/cooperatives/:id/trades` or `POST /api/v1/trades/bulk` | Missing, expired, or revoked Bearer JWT | Re-authenticate via `POST /api/v1/auth/challenge` and `POST /api/v1/auth/verify`. |
| `403 Forbidden: cooperative member access required` immediately after `pilot-register` | Public pilot registration grants no roles; the wallet is not yet in `COOPERATIVE_ADMINS` or `COOPERATIVE_MEMBERS` | Ops verifies the cooperative, adds `coop-id:wallet` to the appropriate env allowlist, and restarts the backend. |
| `403` even though the wallet appears in `COOPERATIVE_ADMINS` / `COOPERATIVE_MEMBERS` | Typo in `coop-id` or wallet, missing `:` separator (silently ignored by `parsePairs`), or backend was not restarted after updating env vars | Fix the `coop-id:wallet` entry, restart the backend, and verify `200` on `/api/v1/cooperatives/<coop-id>/trades`. |
| `200` with `items: []` for a cooperative admin | No wallets are listed under `COOPERATIVE_MEMBERS` for that `coop-id` (or the admin's own wallet is only in `COOPERATIVE_ADMINS`, not `COOPERATIVE_MEMBERS`) | Add member wallets (and the admin wallet if its own trades should be included) to `COOPERATIVE_MEMBERS` and restart. |
| `403` or `404` when a cooperative admin calls `/trades/:id`, `/trades/:id/release`, or `/api/admin/*` | Expected least-privilege boundary: cooperative roles are read-only on `GET /cooperatives/:id/trades` | Do **not** escalate a cooperative admin to `ADMIN_STELLAR_PUBKEYS` unless global admin/mediator powers are explicitly approved. |
| `429 RATE_LIMIT_EXCEEDED` on `POST /api/v1/cooperatives/pilot-register` | Client IP exceeded the shared 5 req/hr quota (invalid `400` attempts count), or `TRUST_PROXY` is disabled behind a load balancer so all callers share one proxy IP | Wait `details.retryAfterSeconds` (`RateLimit-Reset` header); ensure `TRUST_PROXY=true` in proxied deployments. |
| Pilot registration record disappeared after deploy/restart | `CooperativeService.pilotRegistrations` is stored only in process memory | Record submitted registrations externally and provision allowlists via ops until the ADR-006 DB migration lands. |
| `POST /api/v1/trades/bulk` returns `200` with entries in `failed[]` | One or more rows failed Soroban build/simulation (`try/catch` is per row) | Fix only the failed row indices and resubmit them in a new request with a fresh `Idempotency-Key`. |
| `400 VALIDATION_ERROR` on `POST /api/v1/trades/bulk` | Empty `trades` array, > 50 rows, invalid StrKey `sellerAddress`, invalid `amountUsdc`, or `buyerLossBps + sellerLossBps !== 10000` | Split CSV into batches of ≤ 50 rows and fix invalid rows before retrying. |
| Bulk imports do not appear on the Grafana pilot cohort dashboard | Request omitted `cooperativeId` (true of `/cooperative/bulk-import` UI today), or caller is not in `COOPERATIVE_ADMINS`/`COOPERATIVE_MEMBERS` for that `cooperativeId` | Pass `cooperativeId` (and optional `region`) via API from a wallet listed in `COOPERATIVE_ADMINS` or `COOPERATIVE_MEMBERS` for that cooperative. |
| `500` on cooperative route middleware | Unexpected runtime error in `requireCooperativeMember` / `requireCooperativeAdmin` (fails closed; never calls `next()`) | Inspect backend logs and OpenTelemetry span attributes (`coop.verdict`, `coop.id`, `coop.address`). |

## Related documentation

- [Pilot Administrator Least Privilege](./pilot-admin-least-privilege.md) — role boundaries, admin endpoint audit map, and monthly review checklist
- [Pilot Launch Runbook](./runbooks/pilot-launch.md) — feature-flag gating (`pilot_program`), launch gates, and pause/rollback
- [ADR-006: Cooperative Account Model](./adr/ADR-006-cooperative-account-model.md) & [ADR-007: Cooperative-Admin Role](./adr/ADR-007-cooperative-admin-role.md)
- [ADR-008: Bulk Trade Import](./adr/ADR-008-bulk-trade-import.md) & [ADR-009: Pilot Cohort Metrics](./adr/ADR-009-pilot-cohort-metrics.md)
- [ADR-013: Pilot Onboarding](./adr/ADR-013-pilot-onboarding.md)
- [API Overview](./api/overview.md), [Trade Endpoints](./api/trades.md), and [Admin Endpoints](./api/admin.md)
- [API Versioning & Deprecation Guarantees](./api-versioning.md)
- [Wallet Recovery Guide](./wallet-recovery-guide.md)
