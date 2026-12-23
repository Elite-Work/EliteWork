# Versioned API Deprecation Guarantees for Web and Mobile Clients

This guide documents how Amana versions its consumer-facing REST API, what
deprecation and sunset guarantees apply to web (`frontend/`) and mobile
(`mobile/`) clients, how to migrate safely between versions, and how to recover
when a client or deployment misroutes traffic.

## Status and current lanes

| Property | Current value | Source |
| :--- | :--- | :--- |
| Current consumer version | `v1` (`API_VERSION = "v1"`) | [`apiVersion.middleware.ts`](../backend/src/middleware/apiVersion.middleware.ts) |
| Recommended consumer lane | `/api/v1/*` | [`app.ts`](../backend/src/app.ts) |
| Deprecated legacy aliases | Root paths matching `PUBLIC_API_BASE_PATHS` (e.g., `/auth/*`, `/trades/*`) | [`apiVersion.middleware.ts`](../backend/src/middleware/apiVersion.middleware.ts) |
| Announced legacy sunset date | `Thu, 01 Jan 2027 00:00:00 GMT` (`LEGACY_SUNSET_DATE`) | [`apiVersion.middleware.ts`](../backend/src/middleware/apiVersion.middleware.ts) |
| Internal / unversioned routes | `/health*`, `/admin/*`, `/api/admin/*` | [`app.ts`](../backend/src/app.ts) |

Both `/api/v1/*` and the legacy root aliases mount the **same** Express router
instance (`createPublicApiRouter()` in
[`publicApi.router.ts`](../backend/src/routes/publicApi.router.ts)) inside
[`app.ts`](../backend/src/app.ts):

```text
Web / Mobile / External Consumer
        │
        ├─ /api/v1/auth/challenge  →  versioned lane   (X-Api-Version: v1)                              [current]
        │
        ├─ /auth/challenge         →  legacy alias     (X-Api-Version: v1, Deprecation: true, Sunset)   [deprecated]
        │
        └─ /health, /api/admin/*   →  unversioned ops  (no version/deprecation headers)                 [internal]
```

Because both consumer lanes share one router instance, request validation,
authentication, rate limits, status codes, and response bodies stay identical
by construction. Parity is verified by
[`api.versioning.test.ts`](../backend/src/__tests__/api.versioning.test.ts).

## Prerequisites

- **Backend**: Running API server (`PORT`, default `4000`) and knowledge of
  [`apiVersion.middleware.ts`](../backend/src/middleware/apiVersion.middleware.ts)
  and [`app.ts`](../backend/src/app.ts).
- **Web client (`frontend/`)**: Environment variables `NEXT_PUBLIC_API_URL`
  (default `http://localhost:4000`) and `NEXT_PUBLIC_API_VERSION_PREFIX`
  (default `/api/v1`). See [`frontend/.env.example`](../frontend/.env.example).
  Next.js inlines `NEXT_PUBLIC_*` values at **build time**, so changing the
  prefix requires rebuilding and redeploying the web bundle.
- **Mobile client (`mobile/`)**: Environment variables `EXPO_PUBLIC_API_URL`
  (or `EXPO_PUBLIC_E2E_API_BASE_URL` for Detox) and
  `EXPO_PUBLIC_API_VERSION_PREFIX` (default `/api/v1`). See
  [`mobile/.env.example`](../mobile/.env.example). `babel-preset-expo` inlines
  `EXPO_PUBLIC_*` values at **bundle transform time**, so changing the lane for
  installed devices requires shipping a new app binary or an EAS OTA update.
- **Verification tools**: `curl` (for live header inspection) and Node.js 22 +
  `pnpm` with stack dependencies installed if running local tests.

## Deprecation guarantees and response headers

### Version and legacy-alias headers

`apiVersionMiddleware` classifies every request after `/health` and attaches
these response headers:

| Header | `/api/v1/*` | Legacy alias (`PUBLIC_API_BASE_PATHS`) | Unversioned (`/health*`, `/admin/*`, `/api/admin/*`) | Meaning |
| :--- | :--- | :--- | :--- | :--- |
| `X-Api-Version` | `v1` | `v1` | Absent | Consumer API version that served the response |
| `Deprecation` | Absent | `true` | Absent | RFC 8594 indicator that the lane is deprecated |
| `Sunset` | Absent | `Thu, 01 Jan 2027 00:00:00 GMT` | Absent | RFC 1123 timestamp after which the legacy alias may be removed |

The 12 base paths that trigger legacy deprecation headers are defined in
`PUBLIC_API_BASE_PATHS` inside
[`apiVersion.middleware.ts`](../backend/src/middleware/apiVersion.middleware.ts):

- `/auth`, `/wallet`, `/users`, `/trades`, `/goals`, `/disputes`,
  `/dispute-categories`, `/stellar`, `/contract`, `/treasury`, `/webhooks`,
  `/evidence`.

### Offset-pagination deprecation header

Separately from URL-lane versioning, endpoints migrating from offset pagination
(`page`/`limit`) to cursor pagination emit a standard `Warning` header via
[`cursorPagination.ts`](../backend/src/lib/cursorPagination.ts):

```http
Warning: 299 - "page/limit offset pagination is deprecated; use cursor/pageInfo.nextCursor instead"
```

Clients should migrate paginated list calls to `cursor` and
`pageInfo.nextCursor` when supported by the endpoint.

### Stability and lifecycle commitments

| Milestone | Guarantee |
| :--- | :--- |
| Current (`v1`) | `/api/v1/*` is the canonical consumer lane. Legacy root aliases remain mounted on the same router with `Deprecation: true` and `Sunset`. |
| Additive changes within `v1` | Non-breaking additions (new endpoints, optional request fields, additive response fields) may land on `/api/v1/*` without a major version bump. Clients must ignore unknown JSON fields (see [trades.md](./api/trades.md#trade-object-fields)). |
| Before removing legacy aliases | Legacy traffic share in request logs must drain to near zero and `LEGACY_SUNSET_DATE` (`Thu, 01 Jan 2027 00:00:00 GMT`) must have passed. Removal is an explicit code change removing `app.use("/", publicApi)` in `backend/src/app.ts` — the middleware itself does **not** automatically reject requests after the sunset date. |
| Before any breaking (`v2`) change | Mount `/api/v2` alongside `/api/v1`, keep `/api/v1` alive and marked with `Deprecation: true` + a `Sunset` date for at least one full minor-release window (longer for mobile builds; see [Mobile release-lag considerations](#mobile-client-contract)), and add parity/contract tests for the changed surfaces. |
| Internal / ops endpoints | `/health*`, `/admin/*`, and `/api/admin/*` carry no version-lane guarantee and are excluded from `/api/v1` prefixing on both web and mobile clients. |

## Web vs. mobile client contracts

### Summary comparison

| Capability | Web (`frontend/`) | Mobile (`mobile/`) |
| :--- | :--- | :--- |
| Prefix env var | `NEXT_PUBLIC_API_VERSION_PREFIX` | `EXPO_PUBLIC_API_VERSION_PREFIX` |
| Default value | `"/api/v1"` (`env.ts`) | `"/api/v1"` (`client.ts`) |
| Empty string (`""`) fallback | **Does not fall back today** (`\|\|` operator treats `""` as falsy and returns `"/api/v1"`) | **Falls back to `""`** (`??` nullish coalescing targets legacy root aliases) |
| URL resolver | `resolveApiUrl()` in [`frontend/src/lib/api/client.ts`](../frontend/src/lib/api/client.ts) | Axios request interceptor + `buildApiUrl()` in [`mobile/src/api/client.ts`](../mobile/src/api/client.ts) |
| Unversioned exclusions | `startsWith("/admin" \| "/api/admin" \| "/health")` | Segment-boundary match on `/admin`, `/api/admin`, `/health`, plus absolute `https?://` URLs |
| Double-prefix protection | None (passing `/api/v1/trades` yields `/api/v1/api/v1/trades`) | Guards `!url.startsWith('/api/v')` so `/api/v1/*` and `/api/v2/*` are never double-prefixed |
| Rollout speed | Immediate on next page load after web deploy | Delayed by app store review and user update adoption (or EAS OTA rollout) |
| Reading `Deprecation` / `Sunset` headers | Currently unread; also blocked cross-origin until CORS exposes them | Currently unread (native HTTP is unaffected by browser CORS) |
| Post-sunset `404` UX | `request()` throws `ApiError(404)` and calls `trackApiFailure()` | [`errorInterceptor.ts`](../mobile/src/api/errorInterceptor.ts) maps unstructured `404` to `UNKNOWN` (`"The request could not be completed. Try again."`) |

### Web client contract

[`frontend/src/lib/api/client.ts`](../frontend/src/lib/api/client.ts) prefixes
all consumer paths centrally via `resolveApiUrl(endpoint)` using
`getApiBaseUrl()` and `getApiVersionPrefix()` from
[`frontend/src/lib/api/env.ts`](../frontend/src/lib/api/env.ts):

- Pass unprefixed consumer paths (for example `/trades`, `/wallet/balance`,
  `/auth/challenge`) to `request()`, `requestWithResult()`, or `resolveApiUrl()`.
  Do **not** prepend `/api/v1` manually — `resolveApiUrl()` does not deduplicate
  an existing `/api/v*` prefix.
- `/admin`, `/api/admin`, and `/health` paths are routed without the version
  prefix.
- **Direct `fetch()` exceptions to keep in mind**:
  - `frontend/src/hooks/useOffline.ts` probes `${getApiBaseUrl()}/health`
    directly (intentional — health is unversioned).
  - `frontend/src/app/api/flags/route.ts` proxies `${BACKEND_URL}/api/admin/features`
    server-side (intentional — admin is unversioned).
  - `frontend/src/stores/notificationStore.ts` calls relative
    `/api/notifications*` paths directly rather than going through `client.ts`.
  - `frontend/src/app/cooperative/page.tsx` falls back to
    `fetch("/api/cooperatives/pilot-register")` only if `api.cooperatives` is
    unavailable (the primary path uses `api.cooperatives.pilotRegister` →
    `/api/v1/cooperatives/pilot-register`).
- **CORS header visibility**: `buildCorsOptions` in
  [`backend/src/app.ts`](../backend/src/app.ts) does not currently configure
  `exposedHeaders` (`Access-Control-Expose-Headers`). Because `X-Api-Version`,
  `Deprecation`, and `Sunset` are not CORS-safelisted response headers, browser
  JavaScript in cross-origin deployments cannot read them via
  `response.headers.get(...)` until `exposedHeaders` explicitly lists them.

### Mobile client contract

[`mobile/src/api/client.ts`](../mobile/src/api/client.ts) configures a shared
Axios instance (`apiClient`, `10000ms` timeout) whose request interceptor
rewrites every relative consumer path using `API_VERSION_PREFIX`
(`process.env.EXPO_PUBLIC_API_VERSION_PREFIX ?? '/api/v1'`):

- Consumer paths (`/auth/challenge`, `/trades`, `/trades/${id}/evidence`, etc.)
  are rewritten to `/api/v1/...`.
- `isUnversionedPath(url)` checks full path segments (`/admin`, `/api/admin`,
  `/health` — so `/administrators` is still versioned as `/api/v1/administrators`)
  and skips absolute `http://` / `https://` URLs.
- Paths that already start with `/api/v` are passed through unchanged to prevent
  double-prefixing.
- `buildApiUrl(path)` applies the exact same rules for non-Axios consumers such
  as receipt share URLs (`buildTradeReceiptUrl` in
  [`mobile/src/api/trade.ts`](../mobile/src/api/trade.ts)).
- **Mobile release-lag considerations**:
  - Because `EXPO_PUBLIC_API_VERSION_PREFIX` is baked into the JS bundle at
    build time, users on older installed builds continue calling whatever lane
    was baked into their binary until they upgrade or receive an OTA update.
  - There is currently **no** minimum-app-version or forced-upgrade interceptor
    (for example `426 Upgrade Required` handling) in
    [`mobile/src/api/errorInterceptor.ts`](../mobile/src/api/errorInterceptor.ts).
    Therefore, operators must **not** remove a deprecated lane until mobile
    traffic on that lane has drained or an OTA/store upgrade has rolled out to
    active devices.
- **Known mobile exceptions**:
  - `mobile/src/services/notification.service.ts` (`storePushTokenOnBackend`)
    calls a hardcoded `fetch("https://api.amana.io/user/push-token", ...)`
    instead of `apiClient`.
  - `mobile/e2e/helpers/mockServer.ts` (Detox E2E harness) matches unversioned
    paths when `EXPO_PUBLIC_API_VERSION_PREFIX=""` is used in E2E runs.

## Known route-coverage exceptions in the backend

Review these current routing behaviors before retiring legacy aliases or
auditing deprecation telemetry:

| Route / group | Current behavior | Implication |
| :--- | :--- | :--- |
| `/notifications/*` and `/cooperatives/*` | Mounted inside `publicApi.router.ts` (available on `/api/v1/*` and root), but **omitted** from `PUBLIC_API_BASE_PATHS` in `apiVersion.middleware.ts`. | Legacy root requests emit no `Deprecation` / `Sunset` headers and log `apiVersion: "unversioned"`, hiding legacy usage from log queries. |
| `POST /webhooks/inbound/:provider` | Mounted **only** at `/webhooks/inbound` in `app.ts` (returns `404` at `/api/v1/webhooks/inbound/:provider`), yet `"/webhooks"` is in `PUBLIC_API_BASE_PATHS`. | Inbound webhook responses emit `Deprecation: true` and `Sunset` even though no `/api/v1` replacement exists yet. Do **not** repoint external webhook providers to `/api/v1/webhooks/inbound/...` until that mount is added. |
| `POST /api/escrow/release` and `/api/cooperatives/*` | Mounted directly in `app.ts` outside `/api/v1`. | Logged as `apiVersion: "unversioned"` with no deprecation headers. |
| `/admin/privacy/users/:walletAddress*` | Defined inside `createPrivacyRouter()` (mounted via `publicApi.router.ts`). | Also reachable under `/api/v1/admin/privacy/...` with `X-Api-Version: v1`. Treat `/admin/privacy/*` as internal admin endpoints. |
| `API_PUBLIC_URL` + OpenAPI (`backend/src/index.ts`) | When `API_PUBLIC_URL` is set in non-production runs, `index.ts` replaces the two-server list in [`openapi.yaml`](../backend/src/docs/openapi.yaml) with a single server entry. | Leave `API_PUBLIC_URL` unset locally if you want Swagger UI (`/api/docs`) to show both `/api/v1` and legacy root servers. |

## Standard workflows

### 1. Verify version and deprecation headers against a running backend

Use real endpoints (such as `POST /auth/challenge`, `GET /health/live`, and
`GET /api/admin/auth/claims`):

```bash
# Versioned consumer lane: expect X-Api-Version: v1, NO Deprecation/Sunset
curl -i -X POST http://localhost:4000/api/v1/auth/challenge \
  -H 'Content-Type: application/json' \
  -d '{"walletAddress":"GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF"}'

# Deprecated legacy alias: expect X-Api-Version: v1, Deprecation: true,
# and Sunset: Thu, 01 Jan 2027 00:00:00 GMT
curl -i -X POST http://localhost:4000/auth/challenge \
  -H 'Content-Type: application/json' \
  -d '{"walletAddress":"GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF"}'

# Unversioned health probe: expect NO X-Api-Version, Deprecation, or Sunset
curl -i http://localhost:4000/health/live
```

### 2. Run automated versioning and client parity tests

```bash
# Backend routing parity and middleware unit tests
cd backend
pnpm test -- api.versioning apiVersion.middleware publicApi.router
cd ..

# Web URL resolver tests
cd frontend
pnpm test -- api-client
cd ..

# Mobile Axios interceptor & buildApiUrl tests
cd mobile
pnpm test -- src/api/client.test.ts
cd ..
```

Consumer-driven contract tests also pin `/api/v1/*` paths for both clients:

- Web Pact specs under `frontend/tests/pact/`
- Mobile Pact spec [`mobile/tests/pact/trades.pact.test.ts`](../mobile/tests/pact/trades.pact.test.ts)
- Backend provider verification [`backend/src/__tests__/trades.pact.verify.test.ts`](../backend/src/__tests__/trades.pact.verify.test.ts)

### 3. Monitor legacy vs. versioned traffic share

[`request.logger.middleware.ts`](../backend/src/middleware/request.logger.middleware.ts)
logs an `apiVersion` field on every completed request (`"request completed"`):

- `"v1"` — versioned lane (`/api/v1/*`)
- `"/api/legacy"` — deprecated legacy alias matching `PUBLIC_API_BASE_PATHS`
- `"unversioned"` — `/health*`, `/admin/*`, `/api/admin/*`, and routes not in
  `PUBLIC_API_BASE_PATHS`

> [!NOTE]
> `apiVersion` is currently emitted in structured Pino request logs only. The
> Prometheus metrics and Grafana panels documented in
> [dashboards.md](./dashboards.md) do not yet export an `apiVersion` label, so
> operators should query structured request logs by `apiVersion` and `userAgent`
> (to distinguish web browsers from mobile builds) before retiring a lane.

### 4. Introduce a new major API version (`v2`)

1. Mount the new router at `/api/v2` in [`backend/src/app.ts`](../backend/src/app.ts)
   while keeping `/api/v1` mounted.
2. Mark `/api/v1` in
   [`backend/src/middleware/apiVersion.middleware.ts`](../backend/src/middleware/apiVersion.middleware.ts)
   with `Deprecation: true` and an explicit RFC 1123 `Sunset` date that leaves
   room for both web deploys and mobile app-update adoption.
3. Add parity and contract tests covering the changed endpoints in `backend/`,
   `frontend/tests/pact/`, and `mobile/tests/pact/`.
4. Update [`backend/src/docs/openapi.yaml`](../backend/src/docs/openapi.yaml)
   servers and endpoint schemas.
5. Roll out the web client with `NEXT_PUBLIC_API_VERSION_PREFIX=/api/v2`
   (rebuild and deploy).
6. Roll out the mobile client with `EXPO_PUBLIC_API_VERSION_PREFIX=/api/v2` via
   an EAS OTA update or app store release, and monitor structured logs until
   `/api/v1` mobile traffic has drained.
7. Only after the `Sunset` date has passed and legacy/old-version traffic is
   drained, remove the deprecated mount from `backend/src/app.ts`.

## Failure and recovery cases

| Failure / symptom | Likely cause | Recovery |
| :--- | :--- | :--- |
| `404` on `/api/v1/api/v1/...` from web client | A caller passed an already-prefixed path to `resolveApiUrl()` (`frontend/src/lib/api/client.ts` has no double-prefix guard) | Pass unprefixed paths (e.g., `/trades`) to `request()` / `resolveApiUrl()`. |
| Setting `NEXT_PUBLIC_API_VERSION_PREFIX=` on web still hits `/api/v1/*` | `getApiVersionPrefix()` in `frontend/src/lib/api/env.ts` uses `\|\|` instead of `??`, so `""` falls back to `"/api/v1"` | Do not rely on `NEXT_PUBLIC_API_VERSION_PREFIX=""` as an emergency fallback unless `env.ts` is updated to use `??` and the web bundle is rebuilt. |
| Browser JS reads `null` for `Deprecation`, `Sunset`, or `X-Api-Version` | Cross-origin CORS response lacks `Access-Control-Expose-Headers` in `backend/src/app.ts` | Inspect headers with `curl -i` or browser DevTools Network tab; if browser JS must read them cross-origin, add `exposedHeaders` to `buildCorsOptions`. |
| Older mobile builds fail with `"The request could not be completed. Try again."` after a lane is removed | Legacy alias or older version was unmounted while older mobile binaries (with baked `EXPO_PUBLIC_API_VERSION_PREFIX`) were still active; `errorInterceptor.ts` maps unstructured `404` to `UNKNOWN` | Re-mount the deprecated router alias in `backend/src/app.ts` (or roll back the backend via [rollback.md](./runbooks/rollback.md)) until an OTA/store update drains those clients. |
| Legacy requests still succeed after `LEGACY_SUNSET_DATE` | `apiVersionMiddleware` is advisory only and never blocks requests by date | Confirm legacy traffic in request logs has drained, then explicitly remove `app.use("/", publicApi)` in `backend/src/app.ts`. |
| Inbound webhook calls fail with `404` after switching to `/api/v1/webhooks/inbound/:provider` | Inbound webhooks are mounted only at `/webhooks/inbound` in `app.ts`, even though `/webhooks` triggers deprecation headers | Keep external webhook providers pointed at `/webhooks/inbound/:provider` until the route is mounted under `/api/v1`. |
| Requests to `/notifications` or `/cooperatives` are missing from `apiVersion: "/api/legacy"` log queries | Neither prefix is in `PUBLIC_API_BASE_PATHS` in `apiVersion.middleware.ts` | Query logs by `path` prefix in addition to `apiVersion` before removing the root `/` mount, or add both prefixes to `PUBLIC_API_BASE_PATHS`. |

## Related documentation

- [API Overview](./api/overview.md) — base URLs, authentication, rate limits, pagination, and idempotency
- [API Errors](./api/errors.md) — error envelope and status codes
- [Golden Signals Dashboard](./dashboards.md) — current observability panels and metrics
- [Rollback Runbook](./runbooks/rollback.md) — reverting a backend deploy safely
- [OpenAPI specification](../backend/src/docs/openapi.yaml) — machine-readable contract
