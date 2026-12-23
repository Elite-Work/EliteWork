# Resuming Trade Creation After a Browser or App Restart

Creating an escrow trade spans local form entry, an API request that builds an
unsigned Soroban transaction (`POST /api/v1/trades`), client-side wallet
signing, on-chain submission, and a separate funding deposit. This guide
explains what survives a browser refresh, browser restart, or mobile app
restart, how to resume cleanly without creating duplicate trades, and how to
recover if a restart interrupts an in-flight submission or signing step.

## Prerequisites

- **Web (`frontend/`)**:
  - Browser `localStorage` and `sessionStorage` enabled (private/incognito
    windows wipe storage when closed).
  - Freighter extension installed, unlocked, and set to the same Stellar
    network as the target Amana environment.
  - Backend reachable at `NEXT_PUBLIC_API_URL` (default `http://localhost:4000`,
    version prefix `/api/v1`).
- **Mobile (`mobile/`)**:
  - `AsyncStorage` and `expo-secure-store` available on the device.
  - External Stellar wallet ready to sign the unsigned XDR.
  - Backend reachable at `EXPO_PUBLIC_API_URL`.
- **API clients / backend**:
  - Redis running so `idempotencyMiddleware`
    ([`idempotency.ts`](../backend/src/middleware/idempotency.ts)) can store
    24-hour idempotency results and 30-second in-flight locks.
  - Soroban RPC reachable; unsigned `create_trade` and `deposit` transactions
    are built with `DEFAULT_TIMEOUT_SECONDS = 300` (**5 minutes**) in
    [`contract.service.ts`](../backend/src/services/contract.service.ts).

## What survives a restart vs. what does not

### Storage and lifetime inventory

| Surface | Artifact | Storage & key | Survives restart? | Notes / expiry |
| :--- | :--- | :--- | :--- | :--- |
| **Web** | Trade wizard form data | `localStorage["amana:draft-trade"]` ([`TradeContext.tsx`](../frontend/src/app/trades/create/TradeContext.tsx)) | **Yes** | No TTL or schema version. Cleared only after `POST /api/v1/trades` + Freighter `signTransaction` + Soroban `sendTransaction` all succeed. |
| **Web** | Trade wizard step (`1 \| 2 \| 3`) | `localStorage["amana:draft-trade"]` | **Effectively no (resets to Step 1)** | `TradeContext.tsx` writes `step: 1` on mount before its restore-step effect runs, so all field values survive while the wizard restarts on Step 1. |
| **Web** | Offline queued trade submits | `localStorage["amana-offline-queue"]` ([`offlineQueueStore.ts`](../frontend/src/stores/offlineQueueStore.ts)) | **Yes** | Stores `{ id, type, endpoint, method, body, idempotencyKey, correlationId, createdAt, attempts }` with no TTL. |
| **Web** | Auth JWT | `sessionStorage["amana_jwt"]` ([`useAuth.tsx`](../frontend/src/hooks/useAuth.tsx)) | **Tab reload: yes; browser restart / tab close: no** | Also auto-cleared 60s before JWT `exp` (default 24h). |
| **Web** | Wallet metadata (`publicKey`, `network`) | `localStorage["amana_wallet_store"]` ([`walletStore.ts`](../frontend/src/stores/walletStore.ts)) | **Yes** | Balances are excluded (`partialize`). |
| **Web** | In-flight submit state (`unsignedXdr`, `tradeId`, disclaimer acceptance, 3s dedup map, online `idempotencyKey`) | React state / in-memory `Map` ([`Step3Review.tsx`](../frontend/src/app/trades/create/steps/Step3Review.tsx), [`actionDedup.ts`](../frontend/src/lib/actionDedup.ts)) | **No** | Lost immediately on refresh or browser restart. |
| **Mobile** | Trade wizard form data **and** step (`0 \| 1 \| 2`) | `AsyncStorage["amana:draft-trade"]` ([`tradeDraft.ts`](../mobile/src/utils/tradeDraft.ts)) | **Yes (both data and step)** | `CreateTradeScreen` awaits `loadTradeDraft()` before enabling `saveTradeDraft()`, so the saved step is preserved. Cleared immediately after `POST /api/v1/trades` returns `{ tradeId, unsignedXdr }`. |
| **Mobile** | Auth JWT & remembered wallet | `expo-secure-store` (`amana_token`, `amana_remembered_wallet`) ([`authStore.ts`](../mobile/src/stores/authStore.ts)) | **Yes** | Survives app restart until the JWT expires (`JWT_EXPIRES_IN`, default 24h). |
| **Mobile** | Navigation stack & in-flight `unsignedXdr` | React Navigation / component state ([`CreateTradeScreen.tsx`](../mobile/src/screens/CreateTradeScreen.tsx)) | **No** | App relaunches to `TradeList` (if authenticated) or `WalletConnect`; mobile has no offline mutation queue and does not send `Idempotency-Key`. |
| **Backend** | Idempotency cache & lock | Redis `idempotency:<METHOD>:<path>:<key>` & `idempotency:lock:...` ([`idempotency.ts`](../backend/src/middleware/idempotency.ts)) | **Yes** | Cache TTL: **24 hours** (`86400s`, `2xx` responses only). Lock TTL: **30 seconds**. |
| **Backend / Chain** | Pending / created trade & unsigned XDR | Postgres `Trade` (`PENDING_SIGNATURE` / `CREATED`); Soroban XDR timeout | **DB row: yes; XDR: 5 min** | Unsigned XDR expires after `300s` (or earlier if the buyer's Stellar sequence number advances). |

## Standard resume paths

### 1. Resuming on the web app (`frontend/`)

1. **Before resubmitting, check whether a trade was already created**:
   If the restart happened *after* you clicked **Lock Funds & Create Trade**
   (and especially if you already approved the Freighter popup), open `/trades`
   first.
   - If the trade already exists in `CREATED` status, **do not submit the
     draft again** — open `/trades/<tradeId>` and proceed to **Deposit Funds**
     (`POST /api/v1/trades/:id/deposit`).
   - If the trade is stuck in `PENDING_SIGNATURE` and you did not sign it in
     Freighter, no funds are locked (see
     [Stage 4 in Failure and recovery](#failure-and-recovery-by-interruption-stage)).
2. **Reopen the wizard**: Navigate to `/trades/create`.
   - Your Step 1 fields (`commodity`, `quantity`, `unit`, `pricePerUnit`,
     `currency`, `sellerAddress`) and Step 2 fields (`buyerRatio`,
     `sellerRatio`, `deliveryDays`, `notes`) are restored automatically from
     `localStorage["amana:draft-trade"]`.
   - The wizard mounts on **Step 1** (`Step1Details.tsx`) because of how
     `TradeContext.tsx` orders its mount effects. Confirm the pre-filled values
     and advance through Step 1 → Step 2 → Step 3.
3. **Re-authenticate if the browser was closed**:
   Because `sessionStorage["amana_jwt"]` is cleared when the browser closes,
   Step 3 (`Step3Review.tsx`) shows **Authentication Required**. Click
   **Sign In** (or **Connect Wallet** if Freighter access was reset) and sign
   the login challenge.
4. **Accept the disclaimer and submit**:
   Click **Lock Funds & Create Trade**, confirm the legal disclaimer modal
   (ephemeral state), approve the Freighter transaction signature, and wait for
   the confirmation screen showing the Trade ID and transaction hash.
   `localStorage["amana:draft-trade"]` is cleared automatically once Soroban
   RPC `sendTransaction` succeeds.
5. **Deposit funds**: Click **View Trade Details** (`/trades/<tradeId>`) to
   build and sign the separate escrow deposit transaction.

### 2. Resuming on the mobile app (`mobile/`)

1. **Relaunch the app**:
   - If `amana_token` in `expo-secure-store` is still valid, the app opens
     directly on `TradeList`.
   - If you were logged out or your token expired, sign back in on
     `WalletConnectScreen` (biometrics, local backup PIN, or manual public key).
2. **Check `TradeList` before submitting**:
   Because mobile does **not** attach an `Idempotency-Key` header on
   `POST /api/v1/trades`, if the app crashed right after you tapped
   **Create Trade**, verify on `TradeList` whether the trade already exists
   before submitting again.
3. **Reopen `Create Trade`**:
   Tap **+ New** / **Create Trade** to navigate to `CreateTradeScreen`
   (navigation stack state is not persisted across restarts).
   - `CreateTradeScreen` loads `AsyncStorage["amana:draft-trade"]` and restores
     **both your form inputs and the exact step** (`0` Details, `1`
     Negotiation, or `2` Review).
   - Avoid tapping **← Back** unless you intend to edit an earlier step,
     because stepping back updates the saved `step` in `AsyncStorage`.
4. **Submit**:
   Tap **Create Trade**. On a successful `201` response, the app immediately
   clears `AsyncStorage["amana:draft-trade"]` and navigates to `TradeDetail`.
   If the request fails (for example while offline), the draft is kept intact
   so you can retry when back online.

### 3. Resuming programmatically (API clients and integrations)

API callers should generate one stable `Idempotency-Key` (UUIDv4) per logical
trade intent and persist it alongside the draft payload before calling
`POST /api/v1/trades`:

```bash
IDEM_KEY="b9f3c6a0-1b2e-4f88-9b70-8a5c3d41c901"

# First attempt (or safe retry after a timeout/restart with the EXACT same body)
curl -i -X POST http://localhost:4000/api/v1/trades \
  -H "Authorization: Bearer $TOKEN" \
  -H "Idempotency-Key: $IDEM_KEY" \
  -H "Content-Type: application/json" \
  -d '{
    "sellerAddress": "GBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBC4",
    "amountUsdc": "125.1234567",
    "buyerLossBps": 5000,
    "sellerLossBps": 5000,
    "commodity": "Maize"
  }'
```

- **Replay within 24 hours**: Returns the original `201 { "tradeId", "unsignedXdr" }`
  with `X-Idempotency-Cache: HIT`.
- **Signing window caveat**: Even though Redis caches `{ tradeId, unsignedXdr }`
  for **24 hours**, the `unsignedXdr` itself expires on Stellar after **5
  minutes (`300s`)** (or sooner if the buyer's Stellar account sequence number
  changed). Only sign a replayed `unsignedXdr` within that 5-minute window.
- **Check existing trades before creating a fresh `Idempotency-Key`**:

```bash
curl "http://localhost:4000/api/v1/trades?status=PENDING_SIGNATURE&limit=20" \
  -H "Authorization: Bearer $TOKEN"

curl "http://localhost:4000/api/v1/trades?status=CREATED&limit=20" \
  -H "Authorization: Bearer $TOKEN"
```

- **Reusable drafts on the server**: For repeated trade structures across
  devices or restarts, use server-side trade templates (`POST /api/v1/trades/templates`,
  `GET /api/v1/trades/templates`, `POST /api/v1/trades/from-template/:templateId`).

## Failure and recovery by interruption stage

| Stage where restart or crash occurred | Server / on-chain state | Local state after restart | Safe recovery procedure |
| :--- | :--- | :--- | :--- |
| **1. Mid-form (before Submit)** | Nothing sent to API or Stellar. | **Web**: Form data saved in `amana:draft-trade` (wizard restarts at Step 1). **Mobile**: Form data and exact step (`0..2`) saved in `amana:draft-trade`. | Reopen `/trades/create` (web) or `Create Trade` (mobile), confirm fields, and submit normally. |
| **2. Queued offline on Web (`amana-offline-queue`)** | Nothing sent yet. | Queued `create-trade` action with its fixed `idempotencyKey` survives in `localStorage["amana-offline-queue"]`; `amana:draft-trade` is still present. | **Current caveats**: (a) After restarting already online, `useOffline().wasOffline` starts `false`, so [`ConnectivityBanner.tsx`](../frontend/src/components/ui/ConnectivityBanner.tsx) will not auto-replay until an offline→online transition; (b) if `sessionStorage["amana_jwt"]` was cleared on browser restart, replay fails with `401` until you sign in; (c) banner replay sends `POST /api/v1/trades` and discards `unsignedXdr` without opening Freighter. Sign in first, inspect `/trades` to see if the action already landed, and clear stale items if needed before submitting cleanly online. |
| **3. Restart while `POST /api/v1/trades` was in flight** | Backend may have inserted a `PENDING_SIGNATURE` Postgres row and (if `Idempotency-Key` was sent) cached `201` in Redis. No funds moved. | Draft remains on both web and mobile. Online web `idempotencyKey` was not persisted; mobile does not send `Idempotency-Key`. | Check `/trades` (`TradeList`) first. API clients holding the original `Idempotency-Key` should retry with the **exact same body** (within 30s the backend polls the in-flight lock every 25ms and returns the real result or `409` + `X-Idempotency-Cache: IN_PROGRESS`; changing the body with the same key returns `409`). |
| **4. Restart after `POST /api/v1/trades` succeeded, before Freighter signature completed** | Postgres has a `PENDING_SIGNATURE` trade row. Nothing was submitted to Soroban; **zero funds are locked**. | **Web**: Draft still in `amana:draft-trade`, but `tradeId` and `unsignedXdr` are lost. **Mobile**: Draft was already cleared and `unsignedXdr` is lost. | No funds are at risk (`POST /api/v1/trades/:id/deposit` rejects trades unless `status === CREATED`). Because there is no endpoint to re-build `create_trade` for an existing `PENDING_SIGNATURE` ID and the original XDR expires after 300s, either replay the `Idempotency-Key` within 5 minutes (API client) or start a fresh trade creation (UI). |
| **5. Crash after Freighter signed & Soroban `sendTransaction` succeeded, before UI cleared draft** | `create_trade` is on-chain (`PENDING` / `DUPLICATE` on RPC); `TRDCRT` event transitions trade to `CREATED`. | **Web**: If the crash happened before `localStorage.removeItem("amana:draft-trade")` in `Step3Review.tsx`, a **stale draft remains** in `localStorage`. | **Anti-duplicate rule**: Always check `/trades` before clicking submit on a restored draft. If the trade already appears as `CREATED`, open `/trades/<tradeId>` to run **Deposit Funds** and ignore/overwrite the stale draft. |
| **6. Restart after on-chain `CREATED`, before funding (`deposit`)** | Trade exists on-chain in `CREATED` status; funds not yet deposited. | Draft is already cleared on both web and mobile. | Open `/trades/<tradeId>` (web) or `TradeDetail` (mobile) and initiate **Deposit** (`POST /api/v1/trades/:id/deposit`, which also supports `Idempotency-Key` and builds a 300s XDR). If a deposit transaction somehow lands on-chain without matching a `CREATED` trade record, operators reconcile it via [orphan-deposit-reconciliation.md](./runbooks/orphan-deposit-reconciliation.md). |
| **7. Corrupt storage, quota exceeded, or private browsing mode** | Unaffected. | Both `TradeContext.tsx` and `mobile/src/utils/tradeDraft.ts` wrap `getItem` / `setItem` / `JSON.parse` in `try/catch` and fall back safely to empty defaults without crashing. | Re-enter the trade details in a normal browser profile with storage enabled. |

## Verification tests

```bash
# Web draft persistence, Step 3 review, and offline queue idempotency tests
cd frontend
pnpm test -- src/app/trades/create/__tests__/Step3Review.test.tsx src/__tests__/offline.queue.test.tsx src/__tests__/accessibility/tradeWizard.axe.test.tsx
cd ..

# Mobile draft persistence and CreateTradeScreen restore/clear tests
cd mobile
pnpm test -- src/utils/tradeDraft.test.ts src/screens/CreateTradeScreen.test.tsx
cd ..

# Backend Redis idempotency lock/cache tests
cd backend
pnpm test -- idempotency.middleware
cd ..
```

## Related documentation

- [Trade API Endpoints](./api/trades.md) — `POST /trades`, `POST /trades/:id/deposit`, and trade lifecycle states
- [API Overview — Idempotency](./api/overview.md#idempotency)
- [Escrow Lifecycle](./escrow-lifecycle.md) — full on-chain and off-chain sequence
- [ADR-004: Idempotency and Retry Strategy](./adr/ADR-004-idempotency-and-retry-strategy.md)
- [ADR-005: Frontend State Management](./adr/ADR-005-frontend-state-management.md)
- [ADR-011: Offline-Queue Action De-duplication](./adr/ADR-011-offline-queue-action-dedup.md)
- [Idempotency Redis Round-Trip Budget](./idempotency-redis-roundtrips.md)
- [Orphan Deposit Reconciliation Runbook](./runbooks/orphan-deposit-reconciliation.md)
- [Wallet Recovery Guide](./wallet-recovery-guide.md)
