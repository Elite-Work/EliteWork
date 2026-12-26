# Participant Data Export, Deletion, and On-Chain Permanence

This guide explains how participants and operators export off-chain account data,
request off-chain data deletion (erasure), and reason about what remains permanently
recorded on the Stellar / Soroban ledger or in immutable compliance and backup stores.

**Audience:** Platform participants (buyers, sellers, cooperative members), backend
operators, and contributors working on privacy or data-retention features.

**Related implementation & policies:**
- Privacy routes: [`backend/src/routes/privacy.routes.ts`](../backend/src/routes/privacy.routes.ts)
- Privacy service: [`backend/src/services/privacy.service.ts`](../backend/src/services/privacy.service.ts)
- Public API router mount: [`backend/src/routes/publicApi.router.ts`](../backend/src/routes/publicApi.router.ts)
- Prisma data schema: [`backend/prisma/schema.prisma`](../backend/prisma/schema.prisma)
- On-chain escrow contract types: [`contracts/amana_escrow/src/types.rs`](../contracts/amana_escrow/src/types.rs)
- Off-chain vs. on-chain partitioning: [`docs/adr/ADR-003-offchain-vs-onchain-data-partitioning.md`](./adr/ADR-003-offchain-vs-onchain-data-partitioning.md)
- PII encryption inventory: [`docs/pii-encryption.md`](./pii-encryption.md)
- Backup retention & erasure re-application: [`docs/backup-retention-policy.md`](./backup-retention-policy.md)
- Soroban mirror restoration runbook: [`docs/runbooks/restore-trade-mirrors-soroban.md`](./runbooks/restore-trade-mirrors-soroban.md)

---

## 1. Prerequisites

### Participant self-service prerequisites

1. **Authenticated wallet session (JWT):** Obtain a bearer token through the standard
   wallet challenge/verify flow documented in [`docs/api/overview.md`](./api/overview.md):
   ```bash
   # 1. Request a single-use challenge
   curl -s -X POST http://localhost:4000/api/v1/auth/challenge \
     -H 'Content-Type: application/json' \
     -d '{"walletAddress":"GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF"}'

   # 2. Sign the challenge with the participant's Stellar wallet, then verify
   curl -s -X POST http://localhost:4000/api/v1/auth/verify \
     -H 'Content-Type: application/json' \
     -d '{"walletAddress":"GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF","signedChallenge":"<signature>"}'
   ```
   Export the returned JWT into `TOKEN` for the examples below.
2. **Versioned API lane:** Use `/api/v1/*` (current). The legacy unversioned aliases
   (`/users/me/export`, `/users/me`) mount the exact same router in
   [`backend/src/routes/publicApi.router.ts`](../backend/src/routes/publicApi.router.ts)
   and emit `Deprecation: true` and `Sunset` headers (see
   [`docs/api-versioning.md`](./api-versioning.md)).
3. **Check active escrows before deletion:** List open trades first so you do not remove
   off-chain context (manifests, notes, evidence references) for an in-flight `FUNDED`
   or `DISPUTED` escrow before settlement:
   ```bash
   curl -s http://localhost:4000/api/v1/trades \
     -H "Authorization: Bearer $TOKEN"
   ```
4. **Wallet address normalization:** `privacy.service.ts` trims and lowercases the wallet
   address (`address.trim().toLowerCase()`) before querying `User.walletAddress`.

### Operator / administrator prerequisites

1. **Admin wallet JWT:** Operator privacy endpoints require both `authMiddleware`
   (valid `Authorization: Bearer <token>`) and `adminMiddleware` (caller wallet listed in
   `ADMIN_STELLAR_PUBKEYS`; see [`docs/pilot-admin-least-privilege.md`](./pilot-admin-least-privilege.md)
   and [`docs/api/admin.md`](./api/admin.md)).
2. **Verified participant identity & ticket record:** Confirm the requester controls the
   target Stellar public key before invoking admin export or deletion on their behalf,
   and record the request in your compliance log using only a non-PII reference ID or
   hashed identifier.

---

## 2. Privacy Endpoint Summary

All four routes are registered by `createPrivacyRouter()` in
[`backend/src/routes/privacy.routes.ts`](../backend/src/routes/privacy.routes.ts) and
mounted under `/api/v1` (and the deprecated root alias):

| Method & Path (under `/api/v1`) | Caller | Auth Requirement | Action |
|---|---|---|---|
| `GET /api/v1/users/me/export` | Participant | `authMiddleware` (Bearer JWT) | Export the caller's off-chain data bundle |
| `DELETE /api/v1/users/me` | Participant | `authMiddleware` (Bearer JWT) | Erase the caller's off-chain user & trade records |
| `GET /api/v1/admin/privacy/users/:walletAddress/export` | Operator / Admin | `authMiddleware` + `adminMiddleware` | Export a target participant's off-chain data bundle |
| `DELETE /api/v1/admin/privacy/users/:walletAddress` | Operator / Admin | `authMiddleware` + `adminMiddleware` | Erase a target participant's off-chain records |

---

## 3. Standard Path: Exporting Participant Data

### Self-service export

```bash
curl -s http://localhost:4000/api/v1/users/me/export \
  -H "Authorization: Bearer $TOKEN" \
  -o participant-export.json
```

### Operator-assisted export

```bash
TARGET_WALLET="GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF"

curl -s "http://localhost:4000/api/v1/admin/privacy/users/${TARGET_WALLET}/export" \
  -H "Authorization: Bearer $ADMIN_TOKEN" \
  -o "participant-export-${TARGET_WALLET}.json"
```

### Response structure and included relations

`exportUserData()` in [`backend/src/services/privacy.service.ts`](../backend/src/services/privacy.service.ts)
returns a single JSON document with `exportedAt` (ISO-8601 UTC timestamp) and `user`:

```json
{
  "exportedAt": "2026-12-19T12:00:00.000Z",
  "user": {
    "id": 42,
    "walletAddress": "gaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaawhf",
    "displayName": "Kano Maize Co-op",
    "createdAt": "2026-10-01T09:00:00.000Z",
    "updatedAt": "2026-12-10T14:30:00.000Z",
    "tradesBought": [],
    "tradesSold": [],
    "initiatedDisputes": [],
    "vaults": [],
    "goals": [],
    "tradeTemplates": [],
    "watchlist": [],
    "refreshTokens": [],
    "wallets": [],
    "webhooks": [],
    "webhookSubscriptions": [],
    "notifications": [],
    "notificationPreference": null
  }
}
```

Specifically, the export includes the `User` profile plus every relation queried by
`exportUserData()`:
- `tradesBought` and `tradesSold` (off-chain `Trade` mirror rows)
- `initiatedDisputes` (`Dispute` rows opened by the wallet)
- `vaults` and `goals` (`Vault` and `Goal` rows)
- `tradeTemplates` and `watchlist` (`TradeTemplate` and `UserWatchlist` rows)
- `refreshTokens` and `wallets` (`RefreshToken` metadata and `UserWallet` bindings)
- `webhooks` (including nested `deliveryAttempts`) and `webhookSubscriptions`
- `notifications` (`InAppNotification` rows) and `notificationPreference` (including `phoneNumber`, if configured)

> [!NOTE]
> **Trade-only CSV/JSON/PDF exports vs. full participant export:**
> `GET /api/v1/trades/export?format=json|csv|pdf` (in
> [`backend/src/routes/trade.export.routes.ts`](../backend/src/routes/trade.export.routes.ts))
> exports paginated trade history or a single trade PDF receipt (`format=pdf&tradeId=<id>`).
> Use `GET /api/v1/users/me/export` for a full participant privacy export.

> [!NOTE]
> **Field encryption status:** See [`docs/pii-encryption.md`](./pii-encryption.md) for the
> current encryption classification of each column. `User.displayName` and
> `NotificationPreference.phoneNumber` are currently stored as plaintext (tracked as gaps
> F1–F2), whereas `DeliveryManifest` driver PII and `TradeNote.content` are stored as
> AES-256-GCM ciphertext envelopes (`keyVersion:salt:iv:ciphertext:tag`).

---

## 4. Standard Path: Deleting Participant Data (Off-Chain Erasure)

### Step 1 — Export before deleting (recommended)

Download the JSON export using Section 3 so the participant has a copy of their off-chain
trade history, templates, and receipts before erasure removes those database rows.

### Step 2 — Invoke erasure

Self-service deletion:

```bash
curl -s -X DELETE http://localhost:4000/api/v1/users/me \
  -H "Authorization: Bearer $TOKEN"
```

Operator-assisted deletion:

```bash
TARGET_WALLET="GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF"

curl -s -X DELETE "http://localhost:4000/api/v1/admin/privacy/users/${TARGET_WALLET}" \
  -H "Authorization: Bearer $ADMIN_TOKEN"
```

Expected response (`200 OK`):

```json
{
  "erased": true,
  "walletAddress": "gaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaawhf"
}
```

### What `eraseUserData()` executes transactionally

Inside a single `prisma.$transaction(...)` in
[`backend/src/services/privacy.service.ts`](../backend/src/services/privacy.service.ts):

1. Verifies the `User` row exists (`walletAddress` normalized to lowercase); otherwise
   throws `AppError(ErrorCode.NOT_FOUND, "User not found", 404)`.
2. Deletes `TradeEvidence` rows uploaded by the wallet (`uploadedBy = walletAddress`).
3. Deletes `Trade` rows where `buyerAddress = walletAddress` or
   `sellerAddress = walletAddress`. By Prisma foreign-key `onDelete: Cascade` rules in
   [`backend/prisma/schema.prisma`](../backend/prisma/schema.prisma), this also cascades
   to those trades' `Dispute`, `DeliveryManifest`, `TradeEvidence`, `TradeNote`,
   `UserWatchlist`, and `EscrowReleaseMilestone` rows.
4. Deletes the `User` row. By `onDelete: Cascade`, this cascades to `TradeTemplate`,
   `UserWatchlist`, `Goal`, `RefreshToken`, `UserWallet`, `Webhook` (and
   `WebhookDeliveryAttempt`), `WebhookSubscription`, `InAppNotification`, and
   `NotificationPreference`.

### Step 3 — Revoke active access JWTs immediately

Deleting `User` cascades to `RefreshToken` rows, preventing future refreshes, **but any
already-issued access JWT stays valid until its `exp` claim (default 24 hours via
`JWT_EXPIRES_IN`) unless explicitly denylisted in Redis.**

- **Participant:** call `POST /api/v1/auth/logout` with the active bearer token immediately
  after `DELETE /api/v1/users/me` (or right before signing out):
  ```bash
  curl -s -X POST http://localhost:4000/api/v1/auth/logout \
    -H "Authorization: Bearer $TOKEN"
  ```
- **Operator:** revoke active sessions via `POST /api/admin/sessions/revoke` (see
  [`docs/api/admin.md`](./api/admin.md)).

### Step 4 — Schedule IPFS unpinning (operator follow-up, when applicable)

`eraseUserData()` deletes `TradeEvidence` metadata rows from PostgreSQL, not the binary
files stored on IPFS/Pinata. After any open dispute appeal window closes (minimum 90 days
per [`docs/backup-retention-policy.md`](./backup-retention-policy.md)), operators unpin
associated evidence CIDs from Pinata.

---

## 5. Data Boundary: Deleted vs. Retained Off-Chain vs. On-Chain Permanence

Because Amana is an on-chain Soroban escrow protocol with an off-chain PostgreSQL mirror
([`ADR-003`](./adr/ADR-003-offchain-vs-onchain-data-partitioning.md)), deletion applies
only to mutable off-chain state. **Public blockchain data cannot be deleted.**

| Data Store / Class | Examples | Affected by `DELETE /users/me`? | Permanence & Retention Notes |
|---|---|---|---|
| **Off-chain participant & trade tables (PostgreSQL)** | `User`, `Trade`, `DeliveryManifest` (encrypted PII), `TradeEvidence` (metadata), `TradeNote` (encrypted), `Dispute` on deleted trades, `TradeTemplate`, `UserWatchlist`, `Goal`, `RefreshToken`, `UserWallet`, `Webhook`, `WebhookDeliveryAttempt`, `WebhookSubscription`, `InAppNotification`, `NotificationPreference` | **Deleted atomically** (except non-cascading FK blockers; see Section 6) | Removed immediately from live PostgreSQL. |
| **Off-chain compliance, settlement & idempotency tables (PostgreSQL, no `User` FK)** | `EscrowAudit`, hash-chained `AdminActionAudit`, `PayoutIntent`, `SettlementRejection`, `Stream`, `StreamClawbackEvent`, `OrphanDeposit`, `ContractPauseLog`, `NotificationDelivery` | **Not deleted** | Retained to preserve tamper-evident audit chains, payout idempotency keys, and financial settlement integrity. |
| **Encrypted database backups (Aurora PITR + S3)** | Aurora 35-day PITR snapshots; GPG-encrypted S3 daily (7), weekly (4), monthly (12) logical backups | **Not retroactively edited** | Expire automatically under the bounded `7d / 4w / 12m` rotation schedule; any restore must re-apply the erasure log before serving traffic ([`docs/backup-retention-policy.md`](./backup-retention-policy.md)). |
| **IPFS / Pinata evidence media** | Proof-of-delivery videos and dispute evidence files referenced by CID | **Metadata deleted; media bytes untouched** | Unpinned from Pinata only after the post-resolution appeal window; content-addressed copies fetched by third-party IPFS peers cannot be forcibly erased. |
| **Stellar / Soroban ledger (on-chain `contracts/amana_escrow`)** | `TradeV0` (`trade_id`, `buyer`, `seller`, `token`, `amount`, `status`, `created_at`, `updated_at`, `funded_at`, `delivered_at`, `buyer_loss_bps`, `seller_loss_bps`, `expires_at`), `TradeEvent` records, contract events (`TRDCRT`, `TRDFND`, `TRDDLV`, `TRDCMP`, `TRDDSP`, `TRDCNL`), SHA-256 manifest blind-index hashes (`driverNameHash`, `driverIdHash`), on-chain evidence CIDs, and Stellar token transfers | **Never deleted (immutable)** | Public, append-only blockchain ledger. Plaintext PII (driver names, ID numbers, vehicle registrations, route notes, phone numbers) is **never** written on-chain (see [`docs/pii-encryption.md`](./pii-encryption.md) §1b). |

### Verifying authoritative on-chain state independently

Even after off-chain records are deleted, anyone can inspect authoritative on-chain escrow
state directly from Soroban RPC without relying on the PostgreSQL mirror:

```bash
curl -s "http://localhost:4000/api/v1/contract/${CONTRACT_ID}/state?tradeId=${TRADE_ID}"
```

---

## 6. Important Failure and Recovery Cases

### Case A — `401 Unauthorized` or `403 Forbidden`

- **Cause:** Missing, expired, or revoked JWT (`401`), or calling an `/admin/privacy/...`
  route with a wallet not present in `ADMIN_STELLAR_PUBKEYS` (`403`).
- **Recovery:**
  1. Re-authenticate via `POST /api/v1/auth/challenge` and `POST /api/v1/auth/verify`.
  2. For operator calls, confirm the caller's wallet appears in `ADMIN_STELLAR_PUBKEYS`
     and follow [`docs/pilot-admin-least-privilege.md`](./pilot-admin-least-privilege.md).

### Case B — `404 Not Found` (`User not found`)

- **Cause:** No `User` row exists for the normalized lowercase wallet address (either the
  wallet only transacted on-chain without creating an off-chain profile, or erasure was
  already completed).
- **Recovery:**
  1. Confirm the Stellar public key has no typos or leading/trailing whitespace.
  2. Verify whether the wallet still has on-chain escrow state via
     `GET /api/v1/contract/:contractId/state?tradeId=<id>` (on-chain state persists even
     when no off-chain `User` exists).

### Case C — Erasure fails and rolls back due to non-cascading foreign keys (`Vault` or `Dispute`)

- **Cause:** In [`backend/prisma/schema.prisma`](../backend/prisma/schema.prisma),
  `Vault.owner` (`ownerAddress` → `User.walletAddress`) and `Dispute.initiatorUser`
  (`initiator` → `User.walletAddress`) do **not** declare `onDelete: Cascade`. If a
  participant owns a `Vault` row (or initiated a `Dispute` on a trade where they are not
  the buyer or seller), `tx.user.delete` fails with a PostgreSQL foreign-key constraint
  error and `prisma.$transaction` rolls back all deletions atomically — leaving no partial
  erasure.
- **Recovery (operator):**
  1. Export the participant's data first (`GET /api/v1/admin/privacy/users/:walletAddress/export`)
     and check `user.vaults` and `user.initiatedDisputes`.
  2. Ensure any active savings vault balance is withdrawn on-chain and any open dispute is
     resolved.
  3. Under a reviewed database maintenance ticket, remove or archive the blocking off-chain
     `Vault` / unrelated `Dispute` mirror rows, then re-run
     `DELETE /api/v1/admin/privacy/users/:walletAddress` and verify `{ "erased": true }`.

### Case D — Deletion requested while an escrow trade is still `FUNDED` or `DISPUTED`

- **Impact:** Deleting off-chain rows **does not cancel or refund on-chain escrow funds**,
  and removing `Trade` rows where the user is `buyerAddress` or `sellerAddress` also
  removes those mirror rows (and their `DeliveryManifest` / `TradeEvidence` metadata) from
  the counterparty's off-chain `GET /api/v1/trades` view.
- **Recovery:**
  1. Advise participants to finish settlement or wait for trade expiry/dispute resolution
     before calling `DELETE /api/v1/users/me`.
  2. If deletion already happened mid-trade, the counterparty and mediator can verify the
     authoritative on-chain trade via `GET /api/v1/contract/:contractId/state?tradeId=<id>`
     and complete settlement on-chain (`release_funds`, `resolve_dispute`, or
     `claim_expiry_refund`). If an operator must rebuild trade mirrors for an active
     dispute, follow [`docs/runbooks/restore-trade-mirrors-soroban.md`](./runbooks/restore-trade-mirrors-soroban.md).

### Case E — Erased data reappears after a database backup restore or Soroban replay

- **Cause:** Restoring an older Aurora snapshot or S3 dump (`scripts/db-restore.sh`) brings
  back rows that existed before the erasure date; replaying historical Soroban events
  ([`docs/runbooks/restore-trade-mirrors-soroban.md`](./runbooks/restore-trade-mirrors-soroban.md))
  can recreate off-chain `Trade` mirror rows for historical on-chain events.
- **Recovery (operator):**
  1. Maintain a restricted, non-PII erasure register (hashed wallet identifier + erasure
     timestamp + ticket ID).
  2. After any PITR restore or `scripts/db-restore.sh` execution, re-run
     `DELETE /api/v1/admin/privacy/users/:walletAddress` for every erasure recorded since
     the backup timestamp **before** reopening public API traffic (required by
     [`docs/backup-retention-policy.md`](./backup-retention-policy.md)).
  3. Run `npx ts-node backend/scripts/verify-pii-encryption.ts` after any restore or
     migration touching encrypted PII tables.

### Case F — Deleted participant's access token still works briefly after erasure

- **Cause:** Stateless JWTs remain accepted until `exp` unless their `jti` is added to the
  Redis revocation denylist.
- **Recovery:** Call `POST /api/v1/auth/logout` with the participant's token or have an
  admin call `POST /api/admin/sessions/revoke`.
