# Path-Payment Quote Expiry and Slippage Behavior

This guide explains how Amana discovers, caches, expires, and validates Stellar DEX path-payment quotes, and how slippage bounds are enforced both off-chain in the backend and on-chain in the Soroban escrow contract.

It is intended for:
- **Contributors** working on quote discovery, payment envelope builders, or escrow settlement.
- **Participants / integrators** consuming `GET /wallet/path-payment-quote` and building strict-send / strict-receive path payments.
- **Operators** tuning cache TTLs, slippage tolerances, and recovering failed or stale path-payment flows.

---

## 1. Prerequisites

### Backend Environment Configuration

Path-payment quote expiry and slippage bounds are validated at startup in [`backend/src/config/env.ts`](../backend/src/config/env.ts):

| Variable | Type / Constraints | Default | Purpose |
| :--- | :--- | :--- | :--- |
| `QUOTE_CACHE_TTL_SECONDS` | Positive integer | `30` | Maximum lifetime (in seconds) of a cached Horizon path-payment quote in Redis and in `getCachedQuote` freshness checks. |
| `QUOTE_MAX_SLIPPAGE_BPS` | Integer `0`–`10000` | `500` (`5.00%`) | Maximum allowed basis-point deviation between a cached quote and a fresh quote evaluated by `isQuoteWithinSlippage`. |
| `STELLAR_NETWORK` | `testnet` \| `mainnet` | `testnet` | Selects `USDC_ISSUER_TESTNET` vs `USDC_ISSUER_MAINNET` for quote destinations and transaction network passphrase. |
| `REDIS_URL` | Redis connection URL | — | Backing store for `quote:path:*` cache keys. Cache reads/writes fail open if Redis is unavailable (see [`docs/redis-resilience.md`](./redis-resilience.md)). |

### Caller & On-Chain Prerequisites

1. **Authenticated JWT**: `GET /wallet/path-payment-quote` requires `Authorization: Bearer <token>` (enforced by `authMiddleware` in [`backend/src/routes/wallet.routes.ts`](../backend/src/routes/wallet.routes.ts)).
2. **Valid Stellar accounts & trustlines**: The buyer's source account must exist on the target Stellar network and hold sufficient balance of the source asset (e.g., `NGN` or `XLM`).
3. **Escrow contract setup** (for on-chain path-payment deposits):
   - `DataKey::SourceToken` is configured on [`contracts/amana_escrow/src/lib.rs`](../contracts/amana_escrow/src/lib.rs).
   - The target trade is in `TradeStatus::Created`.
   - No `DataKey::PathPaymentIntent(trade_id)` is already pending for that trade.

---

## 2. Architecture & Component Map

| Layer | File | Responsibility |
| :--- | :--- | :--- |
| Quote HTTP endpoint | [`backend/src/routes/wallet.routes.ts`](../backend/src/routes/wallet.routes.ts) | Validates `sourceAmount` and `sourceAsset` query params and returns `{ routes }`. |
| Quote discovery service | [`backend/src/services/pathPayment.service.ts`](../backend/src/services/pathPayment.service.ts) | Checks cache, queries Horizon `strictSendPaths` with `retryAsync` + `horizon-path-payment` circuit breaker, and populates cache. |
| Quote cache & slippage guard | [`backend/src/services/quoteCache.service.ts`](../backend/src/services/quoteCache.service.ts) | Redis cache key construction, TTL expiry validation, explicit invalidation, and `BigInt` slippage comparison (`isQuoteWithinSlippage`). |
| Strict-send XDR builder | [`backend/src/routes/stellar.payment.strictSend.ts`](../backend/src/routes/stellar.payment.strictSend.ts) | Builds unsigned `pathPaymentStrictSend` envelope with `destinationMin` floor and `180`s transaction timeout. |
| Strict-receive XDR builder | [`backend/src/routes/stellar.payment.strictReceive.ts`](../backend/src/routes/stellar.payment.strictReceive.ts) | Builds unsigned `pathPaymentStrictReceive` envelope with `sourceMax` ceiling and `180`s transaction timeout. |
| On-chain escrow enforcement | [`contracts/amana_escrow/src/lib.rs`](../contracts/amana_escrow/src/lib.rs) | `deposit_with_path` records `PathPaymentIntent` (`dest_min`, `cngn_balance_before`); `finalize_path_payment` enforces `dest_amount >= intent.dest_min`. |
| Telemetry | [`backend/src/lib/metrics.ts`](../backend/src/lib/metrics.ts) | Records `path_payment_quote_deviation_bps` histogram via `recordQuoteDeviation(sourceAssetCode, deviationBps)`. |

---

## 3. Standard Path (End-to-End Lifecycle)

```mermaid
sequenceDiagram
    participant Client
    participant API as Backend API
    participant Redis as Redis Quote Cache
    participant Horizon as Stellar Horizon
    participant Escrow as Soroban EscrowContract

    Client->>API: GET /wallet/path-payment-quote?sourceAmount&sourceAsset&sourceAssetIssuer
    API->>Redis: GET quote:path:<asset>:<issuer|default>:<amount>
    alt Cache hit and ageMs <= QUOTE_CACHE_TTL_SECONDS * 1000
        Redis-->>API: CachedQuote (quotedAt)
        API-->>Client: 200 { routes: { quotes, cached: true, freshnessMs: ageMs, quotedAt } }
    else Cache miss or ageMs > QUOTE_CACHE_TTL_SECONDS * 1000
        API->>Horizon: strictSendPaths(sourceAsset, sourceAmount, [USDC])
        Horizon-->>API: Candidate path records
        API->>Redis: SET EX QUOTE_CACHE_TTL_SECONDS (freshnessMs: 0, quotedAt: now)
        API-->>Client: 200 { routes: { quotes, cached: false, freshnessMs: 0, quotedAt } }
    end
    Client->>API: POST /stellar/payments/strict-send (destinationMin) or /strict-receive (sourceMax)
    API-->>Client: Unsigned XDR envelope (timeout: 180s)
    Client->>Escrow: deposit_with_path(trade_id, buyer, source_amount, dest_min, path)
    Escrow-->>Client: Emit PTHINT; persist PathPaymentIntent
    Client->>Escrow: finalize_path_payment(trade_id, caller)
    Escrow-->>Client: Assert dest_amount >= dest_min; transition to Funded; emit PTHPAY
```

### Step 1: Requesting a Path-Payment Quote

```bash
curl -sS \
  "http://localhost:4000/wallet/path-payment-quote?sourceAmount=1000&sourceAsset=NGN&sourceAssetIssuer=GASIVS63V6PAKAMW3ZYEX2RNNB3Q4UMRKDIQHNMH3LRNTSWVHXMTANKE" \
  -H "Authorization: Bearer $JWT_TOKEN" | jq .
```

- `sourceAsset=XLM` or `sourceAsset=native` resolves to `StellarSdk.Asset.native()` and ignores `sourceAssetIssuer`.
- For non-native assets, omitting `sourceAssetIssuer` falls back to the reference issuer `GASIVS63V6PAKAMW3ZYEX2RNNB3Q4UMRKDIQHNMH3LRNTSWVHXMTANKE` and keys the Redis entry with `default` as the issuer segment. Always pass `sourceAssetIssuer` explicitly in production.
- The destination asset is always `USDC` with `USDC_ISSUER_MAINNET` (on `PUBLIC`) or `USDC_ISSUER_TESTNET` (on `TESTNET`).

Example `200 OK` response:

```json
{
  "routes": {
    "quotes": [
      {
        "source_amount": "1000.0000000",
        "source_asset_type": "credit_alphanum4",
        "source_asset_code": "NGN",
        "destination_amount": "0.6512345",
        "destination_asset_type": "credit_alphanum4",
        "destination_asset_code": "USDC",
        "path": []
      }
    ],
    "cached": false,
    "freshnessMs": 0,
    "quotedAt": "2026-07-05T12:00:00.000Z"
  }
}
```

### Step 2: Quote Caching & Exact Expiry Semantics

Quote caching is implemented in [`backend/src/services/quoteCache.service.ts`](../backend/src/services/quoteCache.service.ts):

- **Cache key format**: `quote:path:<sourceAssetCode>:<sourceAssetIssuer|default>:<sourceAmount>`.
  - Different amounts, asset codes, or issuers never collide.
- **Two-layer expiry**:
  1. **Redis TTL**: `setCachedQuote` stores the payload with `EX = getQuoteTtlSeconds()` (default `30` seconds) and `freshnessMs: 0`.
  2. **Application-level age check**: `getCachedQuote` computes `ageMs = Date.now() - new Date(cached.quotedAt).getTime()`:
     - If `ageMs <= ttlSeconds * 1000`, the entry is valid and returned as `{ ...cached, freshnessMs: ageMs }` (the stored object is never mutated).
     - If `ageMs > ttlSeconds * 1000` (even 1 ms past the boundary), `getCachedQuote` logs `"[QuoteCache] Quote expired"` and returns `null`, forcing `PathPaymentService` to fetch a fresh quote from Horizon.
- **Dynamic TTL tightening**: Because `getCachedQuote` re-reads `getQuoteTtlSeconds()` on every read, lowering `QUOTE_CACHE_TTL_SECONDS` immediately invalidates older cached entries that exceed the new window.
- **Explicit eviction**: `invalidateQuoteCache(request)` deletes the targeted Redis key (`redis.del(...)`) without affecting other amounts/pairs, and logs a warning without throwing if Redis is unreachable.

### Step 3: Off-Chain Slippage Validation (`isQuoteWithinSlippage`)

Before acting on a cached quote against a newly fetched market quote, `isQuoteWithinSlippage(cached, freshDestinationAmount, maxSlippageBps)` performs exact integer math using `BigInt` (no floating-point precision loss):

$$\text{deviation} = |\text{cachedDest} - \text{freshDest}| \times 10\,000$$

$$\text{slippageBps} = \left\lfloor \frac{\text{deviation}}{\text{freshDest}} \right\rfloor$$

A quote is accepted if and only if $\text{slippageBps} \le \text{maxSlippageBps}$ (default `QUOTE_MAX_SLIPPAGE_BPS = 500`, i.e. `5.00%`).

**Exact edge-case behavior** (pinned by [`backend/src/services/__tests__/quoteCache.service.test.ts`](../backend/src/services/__tests__/quoteCache.service.test.ts)):
- **Symmetric bounds**: Deviations beyond `maxSlippageBps` are rejected in *both* directions (e.g., for `fresh = 1000000` and `maxSlippageBps = 500`, `950000` is accepted at `500 bps`, while `949000` (`510 bps`) and `1051000` (`510 bps`) are rejected).
- **Empty quote list**: `cached.quotes.length === 0` returns `false`.
- **Zero fresh destination**: `freshDestinationAmount === "0"` returns `false` (guards against division by zero).
- **Deviation telemetry**: Callers comparing cached vs fresh quotes record the basis-point drift with `recordQuoteDeviation(sourceAssetCode, deviationBps)` into the `path_payment_quote_deviation_bps` OpenTelemetry histogram.

### Step 4: Building Transactions & Enforcing On-Chain Slippage Floors

Quotes returned by `GET /wallet/path-payment-quote` are **advisory** — DEX orderbook liquidity can move between quote generation and ledger inclusion. Slippage is enforced at execution time in two places:

1. **Stellar DEX operation bounds (180-second transaction timeout)**:
   - **Strict-send** (`POST /stellar/payments/strict-send` in [`backend/src/routes/stellar.payment.strictSend.ts`](../backend/src/routes/stellar.payment.strictSend.ts)): fixes `sourceAmount` and enforces a minimum output via `destinationMin` (`destMin`). Example for a `500 bps` (5%) tolerance:
     $$\text{destinationMin} = \text{quotedDestinationAmount} \times \frac{10\,000 - \text{slippageBps}}{10\,000}$$
   - **Strict-receive** (`POST /stellar/payments/strict-receive` in [`backend/src/routes/stellar.payment.strictReceive.ts`](../backend/src/routes/stellar.payment.strictReceive.ts)): fixes `destinationAmount` and caps maximum input via `sourceMax` (`sendMax`):
     $$\text{sourceMax} = \text{quotedSourceAmount} \times \frac{10\,000 + \text{slippageBps}}{10\,000}$$
   - Both routes call `builder.setTimeout(180)`, so unsigned or delayed envelopes automatically expire on Stellar after **180 seconds** if not submitted in time.

2. **Soroban escrow contract floor (`deposit_with_path` / `finalize_path_payment`)**:
   - `deposit_with_path(trade_id, buyer, source_amount, dest_min, path)` validates `source_amount > 0` and `dest_min > 0`, transfers `source_amount` to the escrow contract, snapshots `cngn_balance_before`, stores `DataKey::PathPaymentIntent(trade_id)`, and emits `PTHINT` (`PathPaymentInitiatedEvent`).
   - `finalize_path_payment(trade_id, caller)` (callable by the `buyer` or contract `admin`) computes `dest_amount = cngn_after - intent.cngn_balance_before` and asserts:
     ```rust
     assert!(
         dest_amount >= intent.dest_min,
         "Path payment: dest_amount below dest_min"
     );
     ```
   - On success, `trade.amount` is set to `dest_amount`, `trade.status` transitions from `Created` to `Funded`, `DataKey::PathPaymentIntent(trade_id)` is removed, and `PTHPAY` (`PathPaymentExecutedEvent`) is emitted.

---

## 4. Failure Modes & Recovery Cases

| Failure Case | Signal / Error | Cause | Recovery Action |
| :--- | :--- | :--- | :--- |
| **Quote expired before signing** | `freshnessMs` approaches/exceeds `QUOTE_CACHE_TTL_SECONDS * 1000`, or cache logs `"[QuoteCache] Quote expired"` | User paused on checkout screen longer than the 30s TTL (or operator lowered `QUOTE_CACHE_TTL_SECONDS`). | Re-call `GET /wallet/path-payment-quote`, display the refreshed rate to the buyer, and recompute `destinationMin` / `sourceMax` before building the transaction. |
| **Off-chain slippage exceeded** | `isQuoteWithinSlippage(...) === false`; elevated `path_payment_quote_deviation_bps` | Market rate moved beyond `QUOTE_MAX_SLIPPAGE_BPS` (default `500` bps) since `quotedAt`. | Evict the stale cache key (`invalidateQuoteCache`), fetch a fresh quote, warn the buyer of the rate change, and require explicit re-confirmation. |
| **On-chain slippage floor breached** | Contract panic `"Path payment: dest_amount below dest_min"` (or Horizon `op_under_destmin` / `op_over_source_max`) | SDEX liquidity shifted between quote and ledger settlement, delivering less than `dest_min`. | Lower `QUOTE_CACHE_TTL_SECONDS` (e.g., to `10`s) during volatility, ask the buyer to refresh the quote and retry, or fund directly in settlement tokens via `deposit(trade_id)`. See [`docs/runbooks/stellar-path-payment-failure.md`](./runbooks/stellar-path-payment-failure.md). |
| **Transaction envelope timed out** | Horizon rejects submission with `tx_too_late` | More than `180` seconds elapsed between `POST /stellar/payments/strict-send` (or `strict-receive`) and submission. | Discard the expired XDR, fetch a fresh quote, and rebuild a new envelope. Never reuse stale quotes across retries. |
| **Pending path-payment intent collision** | Contract panic `"Path payment already pending"` | A prior `deposit_with_path` stored `DataKey::PathPaymentIntent(trade_id)` that was never finalized. | Inspect on-chain state with `get_trade`. If settlement tokens arrived (`>= dest_min`), run `finalize_path_payment(trade_id, admin)`. Otherwise cancel the trade (`cancel_trade`) and follow [`docs/runbooks/orphan-deposit-reconciliation.md`](./runbooks/orphan-deposit-reconciliation.md). |
| **No liquidity route available** | `200 OK` with `routes.quotes: []` | Orderbooks / AMM pools lack depth for `sourceAmount` on the requested pair. | Split into smaller amounts, choose a more liquid source asset, or fund directly in `USDC` / `cNGN`. |
| **Horizon degraded / circuit breaker open** | `500 { "error": "Failed to fetch quotes" }`; backend logs `"Path payment quote error"` or `"Path payment circuit breaker open"` | Upstream Horizon failed across `retryAsync` backoff `[1000, 2000, 4000, 8000] ms`, or 5 consecutive failures opened `horizon-path-payment` for `30`s (requires 2 half-open successes to close). | Retry with client backoff after the 30s cooldown. Operators should fail over `HORIZON_URL` and flush `quote:path:*` keys per [`docs/runbooks/stellar-path-payment-failure.md`](./runbooks/stellar-path-payment-failure.md). |
| **Redis cache unavailable** | `cache_unavailable` warning in logs; `routes.cached` is always `false` | Redis outage or network partition. | No action required for correctness — `quoteCache.service.ts` fails open to live Horizon queries (see [`docs/redis-resilience.md`](./redis-resilience.md)). Monitor Horizon rate limits until Redis recovers. |

---

## 5. Verification & Operational Commands

### Run Automated Tests Locally

```bash
# Backend quote cache expiry, eviction, and BigInt slippage tests
cd backend && pnpm test -- src/services/__tests__/quoteCache.service.test.ts src/services/__tests__/pathPayment.service.test.ts

# Backend strict-send / strict-receive route tests
cd backend && pnpm test -- src/__tests__/stellar.service.methods.test.ts src/__tests__/env.config.test.ts

# Soroban contract path-payment tests (deposit_with_path & finalize_path_payment)
cd contracts/amana_escrow && cargo test --locked path
```

### Inspect & Flush Cached Quotes (Operators)

```bash
# List active quote cache keys
redis-cli --scan --pattern "quote:path:*"

# Check remaining TTL (seconds) on a specific route key
redis-cli TTL "quote:path:NGN:GASIVS63V6PAKAMW3ZYEX2RNNB3Q4UMRKDIQHNMH3LRNTSWVHXMTANKE:1000"

# Tighten quote cache TTL during high FX volatility
kubectl set env deployment/amana-backend QUOTE_CACHE_TTL_SECONDS=10
```

---

## 6. Related Documentation

- [`docs/api/wallet.md`](./api/wallet.md) — `GET /wallet/path-payment-quote` HTTP contract.
- [`docs/api/stellar.md`](./api/stellar.md) — Stellar proxy endpoints and path-payment query reference.
- [`docs/adr/ADR-001-stellar-path-payment-architecture.md`](./adr/ADR-001-stellar-path-payment-architecture.md) — Architectural decision record for Stellar path-payment routing.
- [`docs/runbooks/stellar-path-payment-failure.md`](./runbooks/stellar-path-payment-failure.md) — On-call incident response for Horizon outages, slippage rejections, and stuck intents.
- [`docs/escrow-lifecycle.md`](./escrow-lifecycle.md) — End-to-end escrow trade state machine.
- [`docs/redis-resilience.md`](./redis-resilience.md) — Fail-open cache policy during Redis outages.
