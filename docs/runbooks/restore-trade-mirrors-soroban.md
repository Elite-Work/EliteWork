# Restore Trade Mirrors from Soroban Events Runbook

Use this runbook when the off-chain PostgreSQL `Trade` mirror (and related
`ProcessedEvent` / dispute mirror rows) is missing, stale, or out of sync with
authoritative on-chain Soroban escrow state — for example after a database
point-in-time recovery (PITR), an [RDS primary failover](./rds-primary-failover.md),
an extended RPC outage, or a corrupted indexer cursor.

## Ownership and Escalation

| Role | Responsibility |
|---|---|
| **Primary Owner** | Platform / Backend On-Call Engineer |
| **Secondary Owner** | Blockchain / Event-Indexer Lead |
| **Escalation** | Incident Commander (see [incident-response.md](./incident-response.md#escalation-matrix)) |

## Trigger Thresholds and Signals

Initiate this runbook when any of the following thresholds are breached:

| Signal | Threshold | Severity | Action |
|---|---|---|---|
| Daily reconciliation drift (`reconciliation_drift_critical`) | Any trade status/amount mismatch > `0` USDC or >= `1` missing on-chain trade | `page` (P1) | Freeze manual settlements; start mirror restore |
| S4 event-processing lag (`event_listener_processing_lag_seconds`) | p95 > `300s` (5 min) sustained for `>= 10m` after RPC recovery | `page` (P1) | Inspect cursor gap; replay missing ledgers |
| Cursor gap (`latest_chain_ledger - max(ProcessedEvent.ledgerSequence)`) | > `100` ledgers (~8–10 minutes) without forward progress | `ticket` (P2) | Verify `EventListenerService` health; plan targeted replay |
| Post-failover / PITR recovery | Any RPO > `0` database restore event | `page` (P1) | Mandatory ledger-window replay from pre-incident cursor |

## Privacy and Sensitive Data Rules

- **Never** log, paste into incident tickets, or emit in metrics any raw
  participant PII: buyer/seller emails, phone numbers, legal names, IP
  addresses, evidence media payloads, or unredacted wallet addresses in
  external alerts.
- Record only non-sensitive operational identifiers in restoration logs and
  postmortems: `tradeId`, `ledgerSequence`, `contractId`, `eventId`,
  `eventType`, and aggregate row counts.
- All ad-hoc SQL verification queries must project aggregate counts or
  `tradeId`/`status` columns only (`SELECT trade_id, status, version`), never
  user contact tables.

## Architecture Context

- **Source of truth**: Soroban `amana_escrow` contract events emitted on-chain.
- **Indexer**: [`backend/src/services/eventListener.service.ts`](../../backend/src/services/eventListener.service.ts)
  polls Soroban RPC, decodes events via `decodeContractEvent`, and calls
  `processEventAtomically()` to persist state changes and insert a
  `ProcessedEvent` deduplication marker (`ledgerSequence`, `contractId`,
  `eventId`) in one Prisma transaction.
- **Handlers**: [`backend/src/services/eventHandlers.ts`](../../backend/src/services/eventHandlers.ts)
  applies idempotent state transitions (`TradeCreated` -> `TradeFunded` ->
  `DeliveryConfirmed` -> `FundsReleased` / `DisputeInitiated` -> `DisputeResolved`)
  guarded by `VALID_PREDECESSORS` and optimistic locking (`version`).

## Step 1 — Contain and Snapshot Current State

1. Open an incident ticket (P1 if production trades are affected) and assign an
   Incident Commander per [incident-response.md](./incident-response.md).
2. Pause automated payout/settlement sweeps if active drift could trigger
   duplicate or premature off-chain actions.
3. Record the current database cursor and trade status distribution (no PII):

```sql
SELECT MAX("ledgerSequence") AS max_ledger,
       MIN("ledgerSequence") AS min_ledger,
       COUNT(*)              AS processed_events_count
FROM "ProcessedEvent";

SELECT status, COUNT(*) AS trade_count
FROM "Trade"
GROUP BY status
ORDER BY status;
```

4. Query the current Soroban RPC latest ledger (`getLatestLedger`) and compute
   the ledger gap (`latest_chain_ledger - max_ledger`).

## Step 2 — Determine Safe Replay Start Ledger

1. Identify the last known-good ledger `L_safe`:
   - **After RDS failover / PITR**: take the earliest ledger from at least
     `30 minutes` (~360 ledgers) before the failover/PITR timestamp.
   - **After RPC / indexer outage**: take `MAX(ProcessedEvent.ledgerSequence)`
     minus a safety overlap of `20` ledgers.
   - **Targeted trade repair**: identify the `TradeCreated` ledger of the
     affected `tradeId` from Soroban RPC `getEvents`.
2. Confirm `L_safe` is within the Soroban RPC node's event retention window
   (typically 24h–7d depending on RPC tier). If `L_safe` predates the primary
   RPC retention window, switch `SOROBAN_RPC_URL` for the replay worker to the
   archival RPC endpoint.

## Step 3 — Dry-Run Audit Against Soroban Events

Before mutating production database rows, verify the scope of missing events:

1. Fetch events from `L_safe` to `latest_chain_ledger` for `CONTRACT_ID` in
   read-only mode and compare `(ledgerSequence, contractId, eventId)` against
   `"ProcessedEvent"`.
2. Verify the count of missing events and affected `tradeId`s matches the
   expected incident window.
3. Confirm no unexpected `eventType` values or schema decode errors appear
   (check `decodeContractEvent` logs; zero decode failures allowed before
   proceeding).

## Step 4 — Execute Idempotent Mirror Restoration

1. Scale down duplicate `EventListenerService` workers if running multiple
   replicas so replay runs from a single coordinated cursor (even though
   `processEventAtomically` handles `P2002` unique-constraint conflicts safely,
   a single worker keeps replay ordering deterministic).
2. If specific `ProcessedEvent` markers were written without their corresponding
   `Trade` mutations (corrupted partial state), delete **only** the verified
   corrupted `ProcessedEvent` rows within `[L_safe, L_end]` inside a reviewed
   transaction; never truncate the entire `ProcessedEvent` table blindly.
3. Configure the event listener start ledger to `L_safe` and restart the
   listener worker:
   - `EventListenerService.start()` resumes from the configured cursor and
     processes events chronologically through `dispatchEvent`.
   - Already-processed valid events are skipped via `isAlreadyProcessed()` and
     the composite unique key `(ledgerSequence, contractId, eventId)`.
   - Valid state transitions are enforced by `VALID_PREDECESSORS` in
     `backend/src/services/eventHandlers.ts`.
4. Monitor replay progress until `event_listener_processing_lag_seconds` drops
   below `60s` and `max_ledger` tracks within `<= 5` ledgers of chain tip.

## Step 5 — Verify Mirror Parity

1. Re-run the trade status distribution query and confirm missing trades are
   present and in their expected terminal/active states.
2. Trigger an on-demand run of the daily reconciliation check
   (`DailyReconciliationService`) and confirm:
   - `reconciliation_drift_warning` = 0
   - `reconciliation_drift_critical` = 0
3. Spot-check at least 3 recovered `tradeId`s against on-chain contract storage
   (comparing `status` and `amountUsdc` only — no participant PII in logs).
4. Re-enable any paused settlement or notification workers.

## Step 6 — Rollback and Escalation

- **If replay introduces decode errors or unexpected status mismatches**:
  1. Immediately stop the replay worker (`EventListenerService.stop()`).
  2. Do **not** manually `UPDATE` trade statuses in production SQL without
     Secondary Owner + Incident Commander approval.
  3. Escalate to the Blockchain / Event-Indexer Lead to inspect ABI/event
     schema drift (`schemas/events/amana_escrow.events.json`).
- **Stand down**: Only after reconciliation reports zero drift for two
  consecutive intervals and S4 lag remains below `300s`. Complete a
  [postmortem](./postmortem-template.md) for any P0/P1 restoration event.
