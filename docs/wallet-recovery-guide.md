# Wallet Recovery Guide for Lost Device and Account Access

Amana uses non-custodial Stellar wallets for identity and transaction signing.
This guide explains how participants and operators recover access after a lost,
broken, or stolen device, a mobile biometric/PIN lockout, or a permanently lost
or compromised Stellar private key — and clearly states what cannot be
recovered.

## Non-custodial model and recovery boundaries

An Amana account is identified solely by its Stellar Ed25519 public key
(`G...`). The backend stores only the lowercase public key (`User.walletAddress`
in [`schema.prisma`](../backend/prisma/schema.prisma)) and never receives,
generates for custody, or persists user secret keys or recovery phrases.

- **Web (`frontend/`)**: Integrates with **Freighter**
  (`@stellar/freighter-api`). The signed backend JWT is stored in
  `sessionStorage["amana_jwt"]` (cleared when the tab or browser closes), and
  non-sensitive wallet metadata (`publicKey`, `network`) is stored in
  `localStorage["amana_wallet_store"]`.
- **Mobile (`mobile/`)**: Stores the backend JWT (`amana_token`), remembered
  public key (`amana_remembered_wallet`), and optional local backup PIN
  (`amana_wallet_pin`) in `expo-secure-store` (iOS Keychain / Android
  Keystore). It never stores Stellar secret keys or mnemonics; on-chain
  transactions are signed externally via a Stellar wallet.
- **No traditional account reset**: There are no passwords, email logins, OAuth
  providers, SMS logins, or social-recovery guardians for user wallets. Phone
  numbers in `NotificationPreference` are strictly for opt-in SMS trade alerts
  and cannot recover account access.

### What is possible vs. not possible

| Scenario | Possible? | Mechanism |
| :--- | :--- | :--- |
| Lost or broken device, **you have your recovery phrase or secret key (`S...`)** | **Yes** | Restore the wallet in Freighter / your Stellar wallet app and sign a fresh auth challenge. All trades and data tied to `G...` return immediately. |
| Stolen or compromised device — revoke active Amana sessions | **Yes** | Self-service single-session sign-out on web (`POST /api/v1/auth/logout`), or admin bulk revocation (`POST /api/admin/sessions/revoke-all`) across all devices. |
| Mobile Face ID / fingerprint failure or forgotten local wallet PIN | **Yes** | Fall back to the 4–6 digit local PIN after 3 failed biometric prompts, or tap **"Forgot PIN? Use a different wallet"** on `WalletConnectScreen`. |
| Permanently lost or compromised wallet key with **active `Funded` or `Disputed` escrows** | **Partial (ops-assisted)** | Operators can freeze the trade (`freeze_trade`) and use `admin_clawback` (or 1-day timelocked `queue_clawback` → `execute_clawback`) to route escrowed funds to a verified replacement Stellar address. |
| Permanently lost wallet key — **unlocked funds in your personal Stellar wallet** | **No** | Amana has no access to your private key. Funds outside active escrow cannot be recovered without your seed phrase or secret key. |
| Re-binding an existing `User` profile, reputation, or on-chain trade party to a new `G...` address | **No** | Neither Postgres nor `amana_escrow` supports wallet migration. A new keypair starts a new Amana profile. |
| Self-service "sign out all devices" for non-admin users | **No** | No `/auth/logout-all` endpoint exists today; bulk revocation requires a global admin calling `POST /api/admin/sessions/revoke-all` (or waiting up to `JWT_EXPIRES_IN`, default 24 hours). |
| Redirecting payout of a **`Delivered`** trade when the **seller** permanently lost their key | **No (without contract upgrade)** | `release_funds` only pays `trade.seller` and `admin_clawback` rejects `Delivered` trades (`CLAWBACK_INVALID_STATUS`). |

## Prerequisites

- **For users restoring on a new device**:
  - Your Freighter 12/24-word recovery phrase or Stellar secret key (`S...`).
  - Freighter browser extension installed (web) or your external Stellar
    signing wallet installed (mobile).
  - The same Stellar network selected in the wallet (`Testnet` or `Mainnet`)
    as the Amana environment you are connecting to.
- **For operators handling session revocation or escrow recovery**:
  - A global admin wallet in `ADMIN_STELLAR_PUBKEYS` and
    `ADMIN_ROUTES_ENABLED=true` on the target backend (see
    [admin.md](./api/admin.md) and
    [pilot-admin-least-privilege.md](./pilot-admin-least-privilege.md)).
  - Multi-party identity verification and governance sign-off before any
    on-chain clawback (see
    [admin-governance.md](../contracts/amana_escrow/docs/admin-governance.md)).

## Standard recovery workflows

### 1. Lost, broken, or replaced device (you have your wallet backup)

#### Web app (`frontend/`)

1. On the replacement device, install the [Freighter](https://www.freighter.app/)
   browser extension and restore your wallet from your 12/24-word recovery
   phrase (or import your Stellar secret key).
2. Confirm Freighter is set to the same Stellar network (`Testnet` or
   `Mainnet`) as the Amana deployment.
3. Open Amana and go to `/settings`
   ([`settings/page.tsx`](../frontend/src/app/settings/page.tsx)).
4. Click **Connect Freighter**, approve site access, and click **Sign In** to
   complete the challenge/verify flow (`POST /api/v1/auth/challenge` →
   `POST /api/v1/auth/verify`).
5. Verify your active trades and balances appear.

> [!NOTE]
> Browser-local state from the old device does **not** sync to the new device:
> any unsent trade wizard draft (`localStorage["amana:draft-trade"]`) or
> offline-queued actions (`localStorage["amana-offline-queue"]`) stayed on the
> old browser. See [resuming-trade-creation.md](./resuming-trade-creation.md)
> before recreating an in-progress trade.

#### Mobile app (`mobile/`)

1. Install your external Stellar signing wallet on the replacement phone and
   restore it from your backup recovery phrase or secret key.
2. Install and open the Amana mobile app.
3. On `WalletConnectScreen`
   ([`WalletConnectScreen.tsx`](../mobile/src/screens/WalletConnectScreen.tsx)),
   enter your restored Stellar public key (`G...`) and complete sign-in.
4. Optionally enable biometric quick-unlock and configure a 4–6 digit local
   backup PIN (`Set up a PIN as a backup`).

### 2. Lost or stolen device — revoking active sessions

If a device is stolen or left signed in, revoke its Amana JWTs immediately.

#### Self-service sign-out (current session only)

- **Web**: Open `/settings` and click **Sign Out**. The web client calls
  `POST /api/v1/auth/logout`, which adds the current token's `jti` to the
  Redis denylist (`revoked_jti:<jti>`) for its remaining lifetime, and clears
  `sessionStorage["amana_jwt"]`.
- **Mobile caveat**: Tapping **Logout** in `TradeListScreen` clears local
  `amana_token` from `expo-secure-store` (while intentionally preserving
  `amana_remembered_wallet`), but **does not call `POST /api/v1/auth/logout`**.
  If the phone was stolen and you need server-side revocation before the 24-hour
  `JWT_EXPIRES_IN` expires, ask an operator to run bulk session revocation
  below.

#### Operator bulk revocation (all devices for any wallet)

A global admin can invalidate every active JWT for a wallet immediately using
[`admin.auth.routes.ts`](../backend/src/routes/admin.auth.routes.ts):

```bash
curl -X POST http://localhost:4000/api/admin/sessions/revoke-all \
  -H "Authorization: Bearer $ADMIN_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{
    "walletAddress": "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF",
    "reason": "User reported lost/stolen device"
  }'
```

This increments `token_version:<wallet_lower>` in Redis via
`AuthService.bumpTokenVersion()`
([`auth.service.ts`](../backend/src/services/auth.service.ts)) and records a
`REVOKE_ALL_SESSIONS` entry in `AdminActionAudit`. Every existing token with
an older `tv` claim is rejected on subsequent API requests (`validateToken`).

> [!WARNING]
> `POST /api/v1/auth/refresh` currently checks the per-token `revoked_jti:<jti>`
> denylist but does **not** check `token_version` before issuing a fresh token
> during the 15-minute post-expiry grace window. If the attacker also controls
> the Stellar private key (not just a copied JWT), they can mint new tokens
> through `/auth/challenge` regardless — treat that as a key compromise (see
> [section 4](#4-permanently-lost-or-compromised-stellar-private-key)).

#### Admin device-bound sessions

When `ADMIN_SESSION_BINDING_ENABLED=true`, operators can inspect and revoke
individual device sessions without revoking other devices (see
[admin-session-device-binding.md](./admin-session-device-binding.md)):

```bash
# List active device-bound sessions for the calling admin wallet
curl http://localhost:4000/api/admin/sessions \
  -H "Authorization: Bearer $ADMIN_TOKEN"

# Revoke every session matching a lost device's deviceHash (or pass {"jti":"..."})
curl -X POST http://localhost:4000/api/admin/sessions/revoke \
  -H "Authorization: Bearer $ADMIN_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"deviceHash": "<device-hash-from-list>"}'
```

On the replacement device, complete wallet challenge/verify and call
`POST /api/admin/auth/step-up` to mint a new device-bound admin token
(`ADMIN_BOUND_JWT_EXPIRES_IN`, default `900s`).

### 3. Mobile biometric or local PIN lockout

The mobile app uses Face ID / fingerprint (`expo-local-authentication`) with a
local 4–6 digit PIN stored in `expo-secure-store` under `amana_wallet_pin`
([`walletPin.ts`](../mobile/src/utils/walletPin.ts)) as a convenience gate for
the remembered public key (`amana_remembered_wallet`).

1. After **3 failed biometric attempts** (`BIOMETRIC_ATTEMPTS_BEFORE_PIN = 3`
   in [`biometrics.ts`](../mobile/src/utils/biometrics.ts)) — or immediately
   when biometrics are locked out, unavailable, or unenrolled — the app shows
   `WalletPinUnlock`.
2. Enter your 4–6 digit local wallet PIN to sign back in as the remembered
   address.
3. **If you forgot the PIN**: Tap **"Forgot PIN? Use a different wallet"**.
   Re-enter your Stellar public key (`G...`) manually on `WalletConnectScreen`.
   Because the local PIN never encrypts keys or authorizes on-chain
   transactions, bypassing it does not risk or lose funds.

### 4. Permanently lost or compromised Stellar private key

#### Step A: Immediate containment (if key may be compromised)

1. **Sweep unlocked funds first**: If you still have momentary access to the
   compromised wallet, immediately transfer any unlocked XLM, cNGN, or USDC to
   a freshly generated Stellar keypair. Consider the old secret key permanently
   burned.
2. **Revoke active Amana sessions**: Contact support (`support@amana.example`
   or your cooperative/pilot operator) and request
   `POST /api/admin/sessions/revoke-all` for the compromised address.
3. **Freeze affected on-chain trades**: An operator with contract admin access
   can call `freeze_trade(trade_id)` on `amana_escrow`
   ([`lib.rs`](../contracts/amana_escrow/src/lib.rs)) to block deposits,
   releases, and clawbacks on specific trades while investigating — without
   pausing the rest of the platform. For a platform-wide emergency, registered
   guardians can call `pause(guardian)` (see
   [incident-response.md](./runbooks/incident-response.md)).

#### Step B: Active escrow recovery by trade status

Every mutating Soroban entrypoint requires on-chain `require_auth()`, and
`amana_escrow` has **no** function to replace `trade.buyer` or `trade.seller`
after `create_trade`. Recovery therefore depends on the trade's exact on-chain
status:

| Trade status | If the **Buyer** lost or compromised their key | If the **Seller** lost or compromised their key |
| :--- | :--- | :--- |
| `Created` (unfunded) | No funds are locked. The **seller** or **admin** cancels via `cancel_trade(trade_id, caller)`. | No funds are locked. The **buyer** (`cancel_by_buyer` / `cancel_trade`) or **admin** cancels via `cancel_trade`. |
| `Funded` (funds locked in escrow) | **Do NOT call `refund`, `claim_expiry_refund`, or `cancel_trade`** — all three transfer funds back to the original (lost or attacker-controlled) `trade.buyer` address. After off-chain ownership verification, an operator uses **Admin Clawback** (`admin_clawback` or 1-day timelocked `queue_clawback` → `execute_clawback`) with `destination` set to the buyer's verified replacement `G...` address (or seller if goods were delivered). | If goods were **not** delivered, the buyer can recover funds via `claim_expiry_refund(trade_id, buyer)` after `expires_at`, or admin can call `cancel_trade(trade_id, admin)` (refunds `trade.buyer`). If goods **were** delivered and the seller needs payout to a new wallet, do **not** confirm delivery and call `release_funds` (which pays the dead `trade.seller` key); use **Admin Clawback** while the trade is still `Funded` or `Disputed` to route payout to the seller's verified replacement `destination`. |
| `Disputed` | Mediators can resolve (`resolve_dispute` / `cast_dispute_vote`), **but** any buyer share goes to the original `trade.buyer` address. If the buyer's key is lost/compromised, use **Admin Clawback** to redirect escrowed funds to a verified `destination` instead. | Same caveat: mediator resolution sends any seller share to `trade.seller`. Use **Admin Clawback** to redirect escrowed funds to a verified replacement `destination`. |
| `Delivered` | Buyer cannot call `release_funds`, **but admin can** call `release_funds(trade_id, admin)` to pay `trade.seller` and complete the trade. | **Critical limitation:** `release_funds` only pays `trade.seller` (dead/compromised key), `refund` requires `trade.seller.require_auth()`, and `admin_clawback` reverts with `CLAWBACK_INVALID_STATUS` on `Delivered` trades. Admin should call `freeze_trade(trade_id)` to prevent accidental release to a lost/stolen key and escalate for governance/upgrade review. |
| `Completed` / `Cancelled` | Terminal on-chain. Funds already settled to the lost address cannot be reversed by Amana. | Terminal on-chain. Funds already settled to the lost address cannot be reversed by Amana. |

For the exact clawback procedures, timelock delays, and CLI/API commands, see:

- [Emergency Clawback Runbook](./runbooks/emergency-clawback.md) — API preview,
  lock, and termination flow (`POST /api/admin/streams/:id/clawback/preview`,
  `lock`, `terminate`, and `POST /treasury/withdraw`).
- [CLI Clawback Guide](./cli-clawback.md) — running
  `backend/scripts/clawback.ts` with `--dry-run` first, then submitting the
  signed XDR via `stellar tx submit`.
- [Timelock Policy](./TIMELOCK_POLICY.md) — 1-day (`86400s`) mandatory delay
  for `queue_clawback` → `execute_clawback` and cancelling via
  `cancel_queued_operation`.

#### Step C: Off-chain records, privacy export, and starting fresh

- **New wallet = new Amana account**: Connecting a newly created Stellar
  keypair creates a separate `User` record. Historical trades, trade templates,
  watchlists, reputation scores, webhooks, and notification preferences remain
  associated with the old `walletAddress`.
- **Exporting or erasing data from the inaccessible wallet**: Self-service
  `GET /api/v1/users/me/export` and `DELETE /api/v1/users/me` require a valid
  token for the old wallet. After verifying ownership off-chain, a global admin
  can export or erase the old wallet's off-chain data via
  [`privacy.routes.ts`](../backend/src/routes/privacy.routes.ts):
  - `GET /admin/privacy/users/:walletAddress/export`
  - `DELETE /admin/privacy/users/:walletAddress`

### 5. Lost or compromised operator / admin wallet or secret

1. **Revoke sessions immediately**: Another global admin calls
   `POST /api/admin/sessions/revoke` (for a single lost device) or
   `POST /api/admin/sessions/revoke-all` for the affected admin wallet.
2. **Remove from allowlists**: Remove the compromised public key from
   `ADMIN_STELLAR_PUBKEYS` (and `COOPERATIVE_ADMINS` / `COOPERATIVE_MEMBERS` if
   present) and restart/redeploy the backend. See
   [pilot-admin-least-privilege.md](./pilot-admin-least-privilege.md#removing-access).
3. **Remove on-chain mediator if applicable**: The env allowlist does not
   revoke on-chain mediator status — remove it separately via
   `DELETE /api/admin/contract/mediators/:address` and sign on-chain.
4. **Rotate server secrets if exposed**:
   - Server signing key `ADMIN_SECRET_KEY`: follow
     [admin-secret-management.md](./admin-secret-management.md) and
     [admin-secret-rotation.md](./admin-secret-rotation.md) (update Secrets
     Manager, restart backend deployment, verify with
     `./scripts/validate-admin-secret.sh`).
   - `JWT_SECRET`: follow zero-downtime rotation in
     [secrets-policy.md](./secrets-policy.md).
5. **If the on-chain contract `Admin` key itself is compromised**:
   - Registered guardians immediately call `pause(guardian)` on `amana_escrow`
     and log the pause via `POST /api/admin/contract/pause`.
   - Cancel any queued malicious timelock operations with
     `cancel_queued_operation(operation_id)` if legitimate admin access still
     exists, and call `set_clawback_enabled(false)` to block immediate
     clawback.
   - Note that `amana_escrow` has **no** `transfer_admin` / `set_admin`
     entrypoint; replacing `DataKey::Admin` requires a timelocked contract
     upgrade (`queue_upgrade` → 7-day delay → `execute_upgrade` per
     [TIMELOCK_POLICY.md](./TIMELOCK_POLICY.md)).
6. **Audit and escalate**: Inspect `GET /api/admin/audit` and
   `GET /api/admin/audit/verify`, and follow
   [incident-response.md](./runbooks/incident-response.md).

## Failure and recovery cases

| Failure / symptom | Cause | Recovery |
| :--- | :--- | :--- |
| `429 Too Many Requests` during sign-in recovery | Either `authLimiter` (`10` req / 15 min) or per-wallet failed-verify lockout (`5` failures in 15 min triggers a 15-min lockout in `auth.service.ts`) | Wait `retryAfterSeconds` (up to 900s), confirm the wallet is signing with the same `G...` key passed to `/auth/challenge`, and retry once. |
| Freighter shows `absent`, `locked`, `wrong-network`, `rejected`, or `timeout` (`8000ms`) on web | Extension missing, locked, set to the wrong Stellar network, popup dismissed, or hung ([`state-machine.ts`](../frontend/src/lib/wallet/state-machine.ts)) | Install/unlock Freighter, switch to matching network (`Testnet` or `Mainnet`), reopen `/settings`, and retry **Connect Freighter**. |
| `401 ADMIN_BINDING_REQUIRED` or `401 ADMIN_CONTEXT_MISMATCH` | Admin session binding is enforced and the token is unbound or used from a different browser/network prefix (`deviceHash` / `ipClass` mismatch) | Re-run wallet challenge/verify on the current device, then call `POST /api/admin/auth/step-up` (see [admin-session-device-binding.md](./admin-session-device-binding.md)). |
| `401 ADMIN_SESSION_REVOKED` | Admin JTI was revoked or expired from Redis | Re-authenticate and run `POST /api/admin/auth/step-up`. |
| Mobile user tapped **Logout** on a lost/shared phone, but old JWT still works | Mobile `TradeListScreen` clears local SecureStore `amana_token` without calling `POST /api/v1/auth/logout` | Request a global admin to run `POST /api/admin/sessions/revoke-all` for the wallet. |
| `CLAWBACK_INVALID_STATUS` when trying to recover a `Delivered` trade | `admin_clawback` only permits `Funded` or `Disputed` trades | Call `freeze_trade(trade_id)` to prevent accidental release to a lost/compromised seller key; if the **buyer** lost their key, admin can still call `release_funds(trade_id, admin)` to pay the seller. |
| Clawback reverts because clawback is disabled | `is_clawback_enabled()` was set to `false` on-chain | Admin must re-enable via `set_clawback_enabled(true)` with governance approval before executing clawback. |
| Funds accidentally refunded to a lost/compromised buyer wallet | `refund`, `claim_expiry_refund`, or `cancel_trade` was executed instead of `admin_clawback` | On-chain settlement is irreversible. Always verify whether the recipient still controls their private key before triggering refunds or cancellations. |

## Related documentation

- [API Overview — Authentication](./api/overview.md#authentication)
- [Wallet API Endpoints](./api/wallet.md)
- [Refresh Token Rotation & Denylist](./releases/2026-09-24-refresh-token-rotation.md)
- [Admin Session Device Binding](./admin-session-device-binding.md)
- [Escrow Lifecycle](./escrow-lifecycle.md)
- [Emergency Clawback Runbook](./runbooks/emergency-clawback.md) and [CLI Clawback Guide](./cli-clawback.md)
- [Timelock Policy](./TIMELOCK_POLICY.md)
- [Admin Secret Management](./admin-secret-management.md), [Admin Secret Rotation](./admin-secret-rotation.md), and [Secrets Policy](./secrets-policy.md)
- [Incident Response Runbook](./runbooks/incident-response.md) and [Threat Model](./threat-model.md)
- [Resuming Trade Creation](./resuming-trade-creation.md)
