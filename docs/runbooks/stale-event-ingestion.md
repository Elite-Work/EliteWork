# Incident Runbook: Stale Stellar Event Ingestion

Use this when the database has stopped following the escrow contract: trades
stay in an old status, or the S4 event-lag alert fires. It covers how to find
the cause, and how to correct the data without applying an event twice.

The chain is the source of truth. Stale ingestion does not move or endanger
escrowed funds by itself, but people may act on the wrong status. How ingestion
works is described in [event-flow.md](../event-flow.md).

## Prerequisites

- Read access to the production database and backend logs. Corrections also need
  a wallet in `ADMIN_STELLAR_PUBKEYS`, or database write access.
- `curl`, `jq`, `psql`, `kubectl`, and the
  [Stellar CLI](https://developers.stellar.org/docs/tools/cli) with any funded
  key alias (only used for reads here).
- An open incident or ticket. Database writes need a second person to review
  them.

```bash
export API=http://localhost:4000             # backend base URL
export TOKEN=<admin bearer token>            # see docs/api/overview.md#authentication
export STELLAR_RPC_URL=<the backend's RPC URL>
export STELLAR_NETWORK=testnet               # or mainnet
export AMANA_ESCROW_CONTRACT_ID=<contract id>
export READER=<any funded key alias>
```

## Four behaviours to know first

1. **The cursor lives in memory.** On startup each pod resumes after the highest
   `ledgerSequence` in `ProcessedEvent`. After that, its cursor only moves when
   that pod successfully processes an event. Every replica runs its own
   listener.
2. **Retries depend on the cursor.** A failed event is retried only while the RPC
   still returns it. Once a later event succeeds, the cursor moves past the
   failed one and it is never retried, whatever its outbox status says.
3. **`PROCESSED` does not mean "applied".** If the trade is not in the status the
   handler expects, the handler changes nothing and the event is still marked
   `PROCESSED`.
4. **"Lag" means time since the last event**, not distance from the chain. A quiet
   contract looks the same as a broken listener.

## 1. Diagnose

### Step 1.1 — Is it stale, or just quiet?

```bash
curl -s "$API/health" | jq '{indexer: .checks.indexer, sorobanRpc: .checks.sorobanRpc,
  lastProcessedLedger: .details.lastProcessedLedger, circuitBreakers: .details.circuitBreakers}'
```

`checks.indexer` reports `down` whenever no event was processed in the last 15
seconds, so it is often `down` on a healthy system. Ask the chain instead.

Get the ledger range the RPC still holds:

```bash
curl -s "$STELLAR_RPC_URL" -H 'Content-Type: application/json' \
  -d '{"jsonrpc":"2.0","id":1,"method":"getHealth"}' | jq '.result'
```

Then list contract events after `lastProcessedLedger`. `START` must be within
`oldestLedger` and `latestLedger`:

```bash
START=<lastProcessedLedger + 1>
curl -s "$STELLAR_RPC_URL" -H 'Content-Type: application/json' -d '{
  "jsonrpc":"2.0","id":1,"method":"getEvents",
  "params":{"startLedger":'"$START"',"xdrFormat":"json",
    "filters":[{"type":"contract","contractIds":["'"$AMANA_ESCROW_CONTRACT_ID"'"]}],
    "pagination":{"limit":100}}}' \
  | jq '.error // (.result.events[] | {ledger, id, topic: .topicJson, value: .valueJson})'
```

The backend acts only on the topics mapped in
[`eventDecoder.ts`](../../backend/src/lib/eventDecoder.ts): `TRDCRT`, `TRDFND`,
`DELCNF`, `RELSD`, `DISINI`, `DISRES` and `CLWBCK`.

Cancellations (`TRDCAN`) and expiry refunds (`TRDEXP`) are **not** ingested, so a
trade closed that way can differ from the chain while ingestion is healthy.
Correct it with [Option 1](#option-1-default-correct-the-trade-status).

| Result | Meaning |
| :--- | :--- |
| No events with those topics | Nothing is missing. Check Step 1.3 for older failures, then stand down |
| One or more | Ingestion is behind. Continue |
| Error about the ledger range | `START` is older than the RPC keeps. See [Case C](#case-c-the-cursor-is-outside-the-rpc-retention-window) |

An RPC provider may scan only part of a long range per request. If the range is
large and the result is empty, repeat with a later `START` before concluding
that nothing happened.

### Step 1.2 — Read the listener logs

```bash
kubectl logs -l app=backend --all-containers --prefix --since=1h --tail=-1 \
  | grep -E "EventListener|EventDecoder"
```

| Log message | Meaning | Go to |
| :--- | :--- | :--- |
| No `[EventListener] Started` after boot, or `Failed to start EventListenerService` | The listener is not running | [Case A](#case-a-the-listener-is-stopped-or-cannot-reach-the-rpc) |
| `Poll failed`, `Backing off`, `Circuit breaker open` | RPC calls are failing | Case A |
| `Poll failed` with a ledger range error, or `Started` with `lastLedger: 0` | The start ledger is not usable | [Case C](#case-c-the-cursor-is-outside-the-rpc-retention-window) |
| `Failed to process event; scheduled for retry`, `Event moved to dead-letter state` | A handler is failing | Step 1.3 |
| `Unknown event symbol` for `DVOTE`, `VIDPRF`, `MNFST` and similar | Normal: the backend ignores these events | — |
| `Unknown event symbol` for a topic listed in Step 1.1 | The deployed backend does not match the contract | [event-schema.md](../event-schema.md) |

### Step 1.3 — Find events that failed or were left behind

```sql
SELECT id, "ledgerSequence", "eventType", "tradeId", status, attempts,
       "lastError", "nextAttemptAt",
       "ledgerSequence" <= (SELECT MAX("ledgerSequence") FROM "ProcessedEvent") AS cursor_has_passed
FROM "ChainEventOutbox"
WHERE status <> 'PROCESSED'
ORDER BY "ledgerSequence", id;
```

- `cursor_has_passed = true`: this event will not be retried on its own, even if
  it is `PENDING` or `RETRYING`.
- `tradeId = 'unknown'`: the decoder could not find the trade ID. See
  [Events with an unknown trade ID](#events-with-an-unknown-trade-id).
- Foreign-key error (`P2003`) in `lastError`: the database has no matching trade
  or user row. Replaying fails again until those rows exist.

`GET /admin/outbox/stats` returns the same counts without database access.
Treat `GET /admin/outbox/health` as a hint only: it reports any recently updated
trade that has no recent outbox row, which includes legitimate updates.
`GET /admin/outbox/gaps` currently always returns an empty list, so an empty
result from it proves nothing.

### Step 1.4 — Compare each affected trade with the chain

```bash
stellar contract invoke --id "$AMANA_ESCROW_CONTRACT_ID" \
  --network "$STELLAR_NETWORK" --source-account "$READER" --send=no \
  -- get_trade --trade_id <TRADE_ID>
```

```sql
SELECT "tradeId", status, version, "updatedAt" FROM "Trade" WHERE "tradeId" = '<TRADE_ID>';
SELECT "tradeId", status, "resolvedAt" FROM "Dispute" WHERE "tradeId" = '<TRADE_ID>';
```

Record both statuses in the ticket. This list is what you reconcile in section 3.

## 2. Restore ingestion

### Case A: the listener is stopped or cannot reach the RPC

1. Confirm the RPC answers (Step 1.1) from inside the cluster's network. Check
   `STELLAR_RPC_URL` and `AMANA_ESCROW_CONTRACT_ID` on the running pods.
2. If the provider is down, change `STELLAR_RPC_URL` to another endpoint **on the
   same network** that still holds the ledgers you need.
3. Restart the backend and check that it resumed:

   ```bash
   kubectl rollout restart deployment/backend
   kubectl rollout status deployment/backend
   kubectl logs -l app=backend --since=5m --tail=-1 | grep "EventListener] Started"
   ```

Restarting is safe. Pods resume from the database, and events that were already
processed are skipped.

### Case B: the listener polls without errors but never advances

Each poll reads at most 100 events and does not request a second page. If 100 or
more ignored or already-processed events follow the cursor, the pod reads the
same page forever.

1. Restart the backend. This is enough if another pod processed later events.
2. If it still does not advance, page through the events with the `getEvents`
   call above, passing the returned `cursor` in `pagination` and leaving out
   `startLedger`.
3. List every event from Step 1.1's topics, correct those trades as in section 3,
   and then move the cursor as in Case C.

### Case C: the cursor is outside the RPC retention window

This happens after a long outage, or when the contract has been quiet for longer
than the RPC keeps events. Every poll then fails until the cursor is moved. A
new, empty database has the same problem, because it has no start ledger.

Events older than `oldestLedger` can no longer be ingested from this RPC.

1. Prefer an RPC endpoint with longer retention. If one covers the gap, use it
   with Case A and you are done.
2. Otherwise list the trades that may have changed, and correct each one as in
   section 3 **before** moving the cursor:

   ```sql
   SELECT "tradeId", status FROM "Trade"
   WHERE status NOT IN ('COMPLETED', 'CANCELLED', 'EXPIRED');
   ```

   Also look for trades that exist on-chain but not in the database, using a
   block explorer's history for the contract.
3. Insert a marker so the listener starts inside the window. Use a ledger a little
   newer than `oldestLedger`, because the window keeps moving. Events at or
   before the marker's ledger are skipped, so include them in the previous step.

   ```sql
   INSERT INTO "ProcessedEvent" ("ledgerSequence", "contractId", "eventId")
   VALUES (<LEDGER>, '<CONTRACT_ID>', 'manual-cursor-<TICKET>');
   ```

4. Restart the backend and confirm that `Started` logs `lastLedger: <LEDGER>`.

The marker makes the lag metric look healthy for a moment. Confirm recovery with
section 4, not with the alert.

## 3. Reconcile the data

Fix the cause first. Correcting trades while handlers are still failing only
hides the problem.

### Option 1 (default): correct the trade status

This endpoint checks each transition, guards against concurrent changes and
writes an audit record. It does not send webhooks or notifications.

```bash
curl -s -X POST "$API/api/admin/trades/batch/status" \
  -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" \
  -d '{"updates":[
        {"tradeId":"<TRADE_ID>","status":"CREATED"},
        {"tradeId":"<TRADE_ID>","status":"FUNDED"}
      ]}' | jq
```

- Set only statuses you confirmed on-chain in Step 1.4.
- List every step in order. The endpoint does not allow skipping, so
  `PENDING_SIGNATURE` to `FUNDED` takes two updates.
- Check `failed` in the response. The HTTP status is `200` even when some updates
  fail.
- It changes the trade status only. It does not create or close a `Dispute` row
  or set timestamps such as `fundedAt`. Close an existing dispute with
  `POST /disputes/<TRADE_ID>/transition` (see
  [mediator-dispute-review.md](./mediator-dispute-review.md)).
- It cannot undo a final status. If the database says `COMPLETED` and the chain
  does not, stop and escalate.

If the event arrives later, it finds the trade already moved on and does nothing.

### Option 2: replay the event

Use this only when you need what the handler does beyond the status, such as
creating the `Dispute` row or sending the webhook. Replay sends webhooks again,
so warn integrators first.

`POST /admin/outbox/replay` resets an outbox row, but does **not** move the
cursor. What you do next depends on `cursor_has_passed` from Step 1.3.

**If the cursor has not passed the event**, reset it and wait for the next poll.
`eventId` here is the outbox row's numeric `id`, not the Stellar event ID:

```bash
curl -s -X POST "$API/admin/outbox/replay" \
  -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" \
  -d '{"eventId": 123}' | jq
```

Do not pass `tradeId` instead. It picks that trade's newest event, which may not
be the one that failed.

**If the cursor has passed the event**, the listener must also be rewound to its
ledger, `L`. All of these must be true, otherwise use Option 1:

- `L` is at or after the RPC's `oldestLedger`.
- Fewer than 100 contract events, of any topic, exist from `L` to now. More than
  that causes Case B.
- Every processed event from `L` onwards has a `PROCESSED` outbox row. That row
  is what stops it from running twice, so this must return `0`:

  ```sql
  SELECT COUNT(*) FROM "ProcessedEvent" p
  LEFT JOIN "ChainEventOutbox" o USING ("ledgerSequence", "contractId", "eventId")
  WHERE p."ledgerSequence" >= <L> AND (o.id IS NULL OR o.status <> 'PROCESSED');
  ```

Then:

1. Take a database backup
   ([database-migration.md](./database-migration.md#backups)).
2. Reset the failed event with the replay endpoint. Also reset any **later**
   events for the same trade, because they were marked `PROCESSED` without being
   applied.
3. Save and remove the newer markers, and set the cursor just before `L`:

   ```sql
   BEGIN;
   CREATE TABLE "ProcessedEvent_backup_<TICKET>" AS
     SELECT * FROM "ProcessedEvent" WHERE "ledgerSequence" >= <L>;
   DELETE FROM "ProcessedEvent" WHERE "ledgerSequence" >= <L>;
   INSERT INTO "ProcessedEvent" ("ledgerSequence", "contractId", "eventId")
   VALUES (<L> - 1, '<CONTRACT_ID>', 'manual-rewind-<TICKET>');
   COMMIT;
   ```

4. Restart the backend. Confirm that at least one new pod logs `Started` with
   `lastLedger: <L - 1>`. If none does, an old pod processed a new event during
   the rollout. Restore the markers (step 6) and start again at a quieter time.
5. Confirm that the reset events are now `PROCESSED` and the trade matches the
   chain.
6. Restore the markers, remove the temporary one, and restart once more:

   ```sql
   BEGIN;
   INSERT INTO "ProcessedEvent"
     SELECT * FROM "ProcessedEvent_backup_<TICKET>" ON CONFLICT DO NOTHING;
   DELETE FROM "ProcessedEvent" WHERE "eventId" = 'manual-rewind-<TICKET>';
   COMMIT;
   ```

   Drop the backup table when the incident is closed.

### Events with an unknown trade ID

`tradeId = 'unknown'` means the decoder did not find a trade ID in the event's
second topic. The current contract publishes `trade_id` in the event **data** and
only the symbol as a topic, so this can affect every event from it.

Replaying cannot help: the event decodes the same way each time. Read the real
trade ID from `valueJson` in Step 1.1 and use Option 1. Then open a backend issue
against [`eventDecoder.ts`](../../backend/src/lib/eventDecoder.ts) if one does
not exist. New events stay affected until it is fixed and deployed.

### What not to do

- Do not delete `ProcessedEvent` or `ChainEventOutbox` rows in bulk. Those rows
  are what prevent an event from being applied twice.
- Do not set an outbox row to `PROCESSED` by hand to clear an alert.
- Do not resubmit the original Stellar transaction. It already succeeded on-chain.

## 4. Verify

- [ ] Step 1.1 shows no unprocessed events with a relevant topic.
- [ ] Step 1.3 returns no rows, or every remaining row is explained in the ticket.
- [ ] Every trade from Step 1.4 matches the chain.
- [ ] A new trade event reaches the database within a few poll intervals
      (`EVENT_POLL_INTERVAL_MS`, 10 seconds by default). Use staging if there is
      no live traffic.
- [ ] Any `manual-*` markers and all manual corrections are recorded in the ticket.

## Escalation

| Situation | Action |
| :--- | :--- |
| Trades cannot be funded or released because of the stale status | P1: [incident-response.md](./incident-response.md) |
| The database shows a final status that the chain does not | P0/P1: stop all corrections and escalate |
| Tokens reached the contract with no matching trade | [orphan-deposit-reconciliation.md](./orphan-deposit-reconciliation.md) |
| The S4 error budget is burning | [slo-burn.md](./slo-burn.md) |

## Related documentation

- [Event flow](../event-flow.md) and [event schema](../event-schema.md)
- [Backend README](../../backend/README.md) and
  [health probes](../../backend/docs/health-probe-semantics.md) (owning stack: backend)
- [Contract interface](../../contracts/amana_escrow/INTERFACE.md) (owning stack: contracts)
- [Escrow lifecycle](../escrow-lifecycle.md)
