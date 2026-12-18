# Release Checklist: Contract, Backend and Clients

Use this checklist when one release touches more than one of the contract,
backend, web and mobile stacks. It sets the order and the stop points; the linked
docs own the detailed commands.

| Stack | Owning docs |
|---|---|
| Contract | [Safe upgrade guide](../../contracts/amana_escrow/docs/safe-upgrade-guide.md), [timelock policy](../TIMELOCK_POLICY.md), [interface](../../contracts/amana_escrow/INTERFACE.md) |
| Backend | [Deployment](./deployment.md), [database migrations](./database-migration.md), [API versioning](../api-versioning.md) |
| Web | [Frontend README](../../frontend/README.md), [deployment](./deployment.md#frontend-deployment) |
| Mobile | [Mobile README](../../mobile/README.md) |

## The rule behind the order

The stacks cannot switch at the same moment. Contract upgrades wait in a
timelock, browsers keep old pages open, and mobile users update when they choose.
So every step must work with both the version before it and the version after it.

1. **Backend first**, able to handle the old and new contract.
2. **Contract second**, once that backend is healthy.
3. **Clients third**, once the API and contract they need are live.
4. **Remove old behavior last**, in a later release.

| Change | Order |
|---|---|
| New contract function or event | Backend → contract → clients |
| Contract function removed or its arguments changed | Stop calling it everywhere → contract. Prefer adding a new function |
| New API field or endpoint | Backend → clients |
| API field removed or its meaning changed | New API version → clients → remove after the `Sunset` date |
| Database column removed | Backend stops using it → migration |
| Client-only change | Clients |

## Prerequisites

- [ ] A release owner, and a named person for each affected stack.
- [ ] The contract admin signer is available to queue **and** execute an upgrade,
      and a guardian can pause the contract.
- [ ] Access to the production database, hosting and monitoring.
- [ ] The current version of every stack is written down: commit, contract ID,
      active WASM hash, and mobile build.
- [ ] The previous WASM file is stored where it can be uploaded again.
- [ ] Announced dates that include the upgrade delay (**7 days** by default).

## 1. Plan and freeze

- [ ] List the changes per stack and pick the order from the table above.
- [ ] Choose one commit for the release and confirm
      [CI](../../.github/workflows/ci.yml) is green on it.
- [ ] Put risky behavior behind a [feature flag](../api/admin.md#feature-flags)
      that is off by default.
- [ ] Write the rollback trigger and the person who decides.
- [ ] Draft the release note from the
      [template](../releases/release-note-template.md).

## 2. Check the interfaces between stacks

Run from the repository root:

```bash
node scripts/check-abi-parity.mjs          # backend's expected functions exist
node scripts/codegen-events.mjs --check    # event clients match the schema
node scripts/check-schema-parity.mjs       # web and backend trade rules match
npx --yes tsx scripts/check-flag-catalog-drift.ts
```

For a contract change, also run:

```bash
./scripts/check-contract-deployment-safety.sh
./scripts/check-storage-layout-gate.sh origin/main
./scripts/simulate-contract-upgrade.sh
```

- [ ] All commands exit `0`.
- [ ] New events follow the [event schema rules](../event-schema.md#evolving-a-schema-safely).
- [ ] Storage changes follow the [storage layout gate](../storage-layout-gate.md).
- [ ] API changes are in `backend/src/docs/openapi.yaml`, and breaking ones
      follow the [versioning policy](../api-versioning.md).
- [ ] The oldest mobile build still in use works with the new backend.

**Stop** if any check fails. Do not regenerate snapshots or generated files just
to make it pass.

## 3. Rehearse on staging and testnet

- [ ] Deploy the backend to [staging](./deployment.md#staging), then run
      `./scripts/staging-validate.sh`.
- [ ] Test the **new backend with the old contract**, because production will run
      that pair during the timelock.
- [ ] Upgrade a testnet contract, then test the **new backend with the new
      contract**.
- [ ] Run one full trade from the web client: create, deposit, submit the
      manifest, confirm and release. Run one dispute too. Use the
      [signing guide](../wallet-network-and-signing.md) to submit and confirm
      each transaction.
- [ ] Test the mobile build against the same backend.
- [ ] Rehearse the rollback.

## 4. Deploy the backend

- [ ] Take a [backup](./database-migration.md#backups) and apply migrations that
      the current backend can tolerate.
- [ ] Follow the [production steps](./deployment.md#production).
- [ ] `GET /health/ready` and `GET /health/startup` return `200`, and
      `GET /health/detail` shows no failing dependency.
- [ ] Existing clients still work, and events are still being processed.

**Stop** here until the backend is stable. Do not queue the upgrade on top of an
unhealthy backend.

## 5. Upgrade the contract

Skip this section if the contract did not change.

The current contract upgrades through `queue_upgrade` and `execute_upgrade`. The
single `upgrade` call in older examples no longer exists, so use the commands
below together with the preparation and verification steps of the
[safe upgrade guide](../../contracts/amana_escrow/docs/safe-upgrade-guide.md).

1. Build and upload the WASM, then record the hash it prints:

   ```bash
   cd contracts/amana_escrow
   cargo build --target wasm32-unknown-unknown --release --features wasm
   stellar contract upload --network <network> --source <admin-alias> \
     --wasm ../target/wasm32-unknown-unknown/release/amana_escrow.wasm
   ```

2. Queue it and record the operation ID:

   ```bash
   stellar contract invoke --network <network> --source <admin-alias> \
     --id <contract-id> -- queue_upgrade --new_wasm_hash <wasm-hash>
   ```

3. During the delay, have a second person rebuild from the release commit and
   compare the hash with the queued one. If anything is wrong, cancel:

   ```bash
   stellar contract invoke --network <network> --source <admin-alias> \
     --id <contract-id> -- cancel_queued_operation --operation_id <operation-id>
   ```

4. After the delay, check that the backend is healthy, then execute:

   ```bash
   stellar contract invoke --network <network> --source <admin-alias> \
     --id <contract-id> -- execute_upgrade --operation_id <operation-id>
   ```

- [ ] `get_schema_version` returns the expected value.
- [ ] A trade from before the upgrade reads back unchanged:

  ```bash
  curl -s "https://<backend-host>/api/v1/contract/<contract-id>/state?tradeId=<trade-id>"
  ```

- [ ] The backend is processing new events without decode warnings.

An upgrade keeps the contract ID. If you deployed a **new** contract instead,
update `AMANA_ESCROW_CONTRACT_ID` on the backend and `NEXT_PUBLIC_CONTRACT_ID` on
the web together, and plan for the trades that remain in the old contract.

## 6. Release the clients

**Web**

- [ ] Build with production values. `NEXT_PUBLIC_*` settings are fixed at build
      time, so never promote a staging build.
- [ ] Check the network settings against the
      [signing guide](../wallet-network-and-signing.md#step-1-configure-one-network-everywhere),
      including its mainnet limitation.
- [ ] Deploy, then repeat a wallet connection and one read-only page check.

**Mobile**

- [ ] Set the same version in `mobile/app.json` and `mobile/app.config.ts`.
- [ ] Build and submit it (`pnpm build` in `mobile/`), allowing for store review.
- [ ] Keep the old API and contract behavior available. You cannot force users
      to update on release day.

## 7. Turn on and watch

- [ ] Enable feature flags gradually, starting with a small
      `rolloutPercentage`.
- [ ] Watch the [golden signals](../dashboards.md), event lag, failed
      transactions and support messages.
- [ ] Publish the release note with the commit, contract ID, WASM hash, backend
      version and client versions.
- [ ] Create the release tag (`vX.Y.Z`), which also starts the
      [SBOM workflow](../sbom.md).
- [ ] Open a follow-up issue to remove the old behavior, with a date.

## Failure and recovery

Prefer the smallest step that stops the harm: turn off the flag, then roll back
the client, then the backend. See [rollback.md](./rollback.md) for details.

| Failure | Action |
|---|---|
| Backend unhealthy before the contract is queued | Roll back the backend. Nothing else has moved |
| Backend unhealthy during the delay | Cancel the queued upgrade, then fix the backend |
| Problem found in the queued WASM | Cancel, fix, and queue again. The full delay restarts |
| Execution fails | The transaction reverts and the old code stays. Read the error and confirm the delay has passed |
| Contract misbehaves after the upgrade | Pause if funds are at risk, open an [incident](./incident-response.md), and queue the previous WASM |
| Backend must roll back after the upgrade | Only to a version that supports the new contract |
| Web client broken | Redeploy the previous build, if it supports the live contract |
| Mobile client broken | Turn off the flag and submit a fix. Installed builds cannot be recalled |
| Migration failed | Follow the [migration rollback steps](./database-migration.md#how-to-roll-back-a-migration) |

**A contract rollback is not instant.** Returning to the previous WASM is another
upgrade, so it waits out the same delay. There is no emergency bypass. In the
meantime a guardian can pause the contract:

```bash
stellar contract invoke --network <network> --source <guardian-alias> \
  --id <contract-id> -- pause --guardian <guardian-address>
```

Pausing blocks `create_trade`, `deposit`, `cancel_trade` and `release_funds`. It
does not block every function, so do not treat it as a complete freeze. Resume
with `unpause` after the cause is fixed and verified.

Rolling back code does not undo on-chain transactions. If funds moved
incorrectly, treat it as an incident.
