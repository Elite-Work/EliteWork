# Incident Runbook: Failed Proof-of-Delivery Pinning

Use this when proof-of-delivery (PoD) videos cannot be pinned to IPFS through
Pinata. For gateway retrieval / streaming failures (`GET /evidence/:cid/stream`),
which are monitored separately, see
[ipfs-evidence-retrieval.md](./ipfs-evidence-retrieval.md). Evidence upload failure is normally **P2**. Treat it as P1 if many
parties are affected while disputes or trade deadlines are close.

**A failed upload is not stored anywhere.** The backend holds the file in memory
only, with no queue and no retry after the request ends. The person who recorded
the video still has the only copy, so ask them to keep it.

## Which upload path failed?

| | Backend API | Web app upload card |
| :--- | :--- | :--- |
| Entry point | `POST /evidence/video` | `VideoUploadCard` in the dispute dialog |
| Route to Pinata | Through the backend | Directly from the browser |
| Credentials | `PINATA_API_KEY` + `PINATA_SECRET` | `NEXT_PUBLIC_PINATA_JWT`, set when the frontend is built |
| Creates a `TradeEvidence` row | Yes | No |
| Where to look | Backend logs and health | The user's browser console and network tab |

`PINATA_JWT` in the backend config is **not** used for uploads, so changing it
does not fix them.

Neither path records the video on-chain. That is a separate
`submit_video_proof` transaction signed by the buyer or seller, and the contract
accepts it **only once per trade**.

## Prerequisites

- Access to backend logs, the backend's secrets and the Pinata dashboard.
- Read access to the database.
- `curl`, `jq` and `kubectl`.
- From the reporter: trade ID, wallet address, time, file size and type, and the
  `x-request-id` or `x-correlation-id` response header.

```bash
export API=http://localhost:4000     # backend base URL
export PINATA_API_KEY=<key>          # load from the secret store
export PINATA_SECRET=<secret>        # do not paste either into tickets
```

## 1. Diagnose

### Step 1.1 — Check health

```bash
curl -s "$API/health" | jq '{ipfs: .checks.ipfs,
  circuit: [.details.circuitBreakers[] | select(.name == "pinata-ipfs")]}'
```

- `ipfs: down` means the credentials were rejected, or Pinata is unreachable.
- `ipfs: up` only proves that the credentials are valid. Uploads can still fail
  on quota, permissions or timeouts.
- The circuit state belongs to the **one pod** that answered. Repeat the call, or
  check each pod.

IPFS is optional for readiness, so pods keep serving traffic while uploads fail.
There is no dedicated alert either; the first sign is usually a user report.

### Step 1.2 — Match the response

In production, `5xx` and some `4xx` bodies say only `Internal server error`. Use
the status code here and the log message in Step 1.3.

| Status | Meaning | Action |
| :--- | :--- | :--- |
| `400` | Invalid trade ID format, or the file content does not match its type | See [Case D](#case-d-the-request-is-rejected-before-pinning) |
| `403` / `404` | The wallet is not the buyer or seller / the trade is not in the database | Check the wallet. For a missing trade see [stale-event-ingestion.md](./stale-event-ingestion.md) |
| `409` in progress | Another request with the same `Idempotency-Key` is running | Wait for it to finish |
| `409` key already used with a different request body | Usually an **earlier upload with this key succeeded** | Look for the evidence row (Step 1.4) before uploading again |
| `413` | Larger than `EVIDENCE_MAX_BYTES` (50 MB by default) | Compress or trim the video |
| `415` | Not MP4 or WebM | Convert it |
| `429` | Over the per-wallet limit (`RATE_LIMIT_EVIDENCE_UPLOAD_MAX`, 20 per hour by default) | Wait for the window to reset |
| `503` | Pinning failed, the circuit is open, or a required malware scan is unavailable | Step 1.3 |
| `500` | Often a database failure **after** a successful pin | [Case C](#case-c-pinned-but-not-recorded) |

### Step 1.3 — Read the logs

```bash
kubectl logs -l app=backend --all-containers --prefix --since=1h --tail=-1 \
  | grep -E "IPFSService|ipfs.upload|IPFS upload|PINATA"
```

| Log content | Cause | Go to |
| :--- | :--- | :--- |
| `Pinata upload failed` with an authentication or permission error | The key is invalid, revoked or lacks pinning permission | [Case A](#case-a-credentials-or-account-limits) |
| `Pinata upload failed` with a plan, quota or rate limit error | Account limit reached | Case A |
| `Pinata upload failed` with `IPFS upload timeout` | The upload took longer than `IPFS_UPLOAD_TIMEOUT_MS` (10 seconds by default) | [Case B](#case-b-pinata-is-slow-or-unavailable) |
| `IPFS upload circuit is temporarily open` | Recent uploads failed; this one was not attempted | Fix the earlier failure first |
| `Missing required env vars: PINATA_API_KEY and PINATA_SECRET` | The secrets are not set on the pod | Case A |
| `File uploaded successfully`, but the user saw an error | Pinned, then a later step failed | [Case C](#case-c-pinned-but-not-recorded) |

The backend retries network errors and HTTP `429`/`5xx` up to three times within
a 30-second budget. Timeouts and other `4xx` errors are not retried. After three
failed uploads in a row the circuit opens for 30 seconds, then lets requests
through again to test.

### Step 1.4 — Check what was saved

```sql
SELECT id, cid, filename, "mimeType", "uploadedBy", "createdAt"
FROM "TradeEvidence" WHERE "tradeId" = '<TRADE_ID>' ORDER BY "createdAt" DESC;
```

Use SQL here, because `GET /trades/:id/evidence` returns `409` for trades without
a dispute.

## 2. Recover

### Case A: credentials or account limits

1. Test the key directly:

   ```bash
   curl -s -w '\n%{http_code}\n' https://api.pinata.cloud/data/testAuthentication \
     -H "pinata_api_key: $PINATA_API_KEY" -H "pinata_secret_api_key: $PINATA_SECRET"
   ```

2. If it is rejected, create a key with file-pinning permission in the Pinata
   dashboard, update `PINATA_API_KEY` and `PINATA_SECRET` in the secret store
   (`amana-secrets` on Kubernetes), and restart. General rotation rules are in
   [secrets-policy.md](../secrets-policy.md).

   ```bash
   kubectl rollout restart deployment/backend
   kubectl rollout status deployment/backend
   ```

   The restart is required, because the client keeps the old key in memory.
3. If the key works, check storage and request limits in the Pinata dashboard.
   **Do not unpin evidence to free space**: it may be the only copy behind a
   dispute.
4. For the web upload card, check that `NEXT_PUBLIC_PINATA_JWT` was set when the
   frontend was built. The example env file and Kubernetes manifest set only
   `PINATA_JWT`, which browser code cannot read; uploads are then sent without
   credentials and rejected. Set or replace it and rebuild. That token is visible to every visitor, so it must be limited to
   pinning files. If it has wider permissions, revoke it and treat it as a leaked
   secret.

### Case B: Pinata is slow or unavailable

1. Check [Pinata's status page](https://status.pinata.cloud/). During an outage,
   tell users to keep the original file and try again later.
2. If Pinata is healthy but large files time out, raise the limit:

   ```bash
   kubectl set env deployment/backend IPFS_UPLOAD_TIMEOUT_MS=30000
   ```

   Keep it below the ingress timeout, and make the change permanent in the
   deployment config so the next deploy does not undo it. A smaller file also
   works as an immediate workaround.
3. The circuit closes by itself after two successful uploads. Do not restart pods
   just to reset it: the next uploads fail the same way if Pinata is still down.

### Case C: pinned but not recorded

The log has `File uploaded successfully` with a CID, but Step 1.4 shows no row.

1. Fix the database problem first.
2. Ask the user to upload **the same file** again, with a new `Idempotency-Key`.
   Identical content normally gets the same CID, and this path repeats the
   ownership and file checks.
3. Do not insert the `TradeEvidence` row by hand unless the original file is
   lost. If it is, have a second person confirm the CID, uploader and trade from
   the logs, and record the insert in the ticket.

### Case D: the request is rejected before pinning

- **The file does not match its type:** re-export it as a real MP4 or WebM.
  Renaming the file does not help.
- **Invalid trade ID format:** this endpoint accepts only UUID trade IDs, while
  trades created on-chain have numeric IDs. Retrying or changing the file cannot
  fix that. Raise it as a backend bug, and use the manual path below if the
  evidence is urgent.

### Manual path for urgent evidence

If uploads cannot be restored before a deadline:

1. Receive the original file through an access-controlled channel. It may show
   people, number plates or locations. Record its digest with
   `shasum -a 256 <file>`.
2. Pin it from the Pinata dashboard and note the CID. Anything pinned can be read
   by anyone who has the CID.
3. Verify it (section 3), then send the CID to the party so they can submit it
   on-chain from **their own** wallet. Operators must not sign for them.
4. Tell the mediator, because no `TradeEvidence` row exists. The mediator panel
   accepts the CID as `/mediator/disputes/<trade id>?cid=<CID>` if it starts with
   `bafy` or `Qm` and the backend has no other evidence for that trade.

## 3. Verify

Check the content, not only the status code. The backend's automatic retries
reuse the same file stream, so an upload that succeeded on a retry may be
incomplete.

```bash
CID=<cid>
curl -s "https://api.pinata.cloud/data/pinList?status=pinned&hashContains=$CID" \
  -H "pinata_api_key: $PINATA_API_KEY" -H "pinata_secret_api_key: $PINATA_SECRET" \
  | jq '.rows[] | {ipfs_pin_hash, size, date_pinned}'

curl -sL "https://gateway.pinata.cloud/ipfs/$CID" | shasum -a 256
```

- [ ] The CID is pinned and the downloaded digest matches the original file.
- [ ] The `TradeEvidence` row exists (backend path) and the video plays.
- [ ] `checks.ipfs` is `up` and the `pinata-ipfs` circuit is `CLOSED` on every pod.
- [ ] A test upload works on staging.
- [ ] **Only then** does the party submit the CID on-chain with
      `submit_video_proof`. A wrong CID cannot be replaced.

If a wrong CID is already on-chain, upload the correct video and, while the trade
is `Disputed`, have the party add it with `submit_evidence`, which accepts
several entries. Tell the mediator which one to use.

## Escalation

| Situation | Action |
| :--- | :--- |
| Uploads fail for all users and the cause is not found the same day | Raise to P1: [incident-response.md](./incident-response.md) |
| A Pinata credential was exposed | Revoke it at once and follow [secrets-policy.md](../secrets-policy.md) |
| Pinned evidence is missing or was unpinned | P1. Ask the uploader for the original, and tell the mediator before they rule |
| The video is pinned but does not play | This is a gateway problem, not a pinning one. Check `IPFS_GATEWAY_URLS` in [backend.md](../backend.md#11-ipfs-egress-hardening) |

## Related documentation

- [Evidence API](../api/evidence.md) and
  [IPFS settings](../backend.md#11-ipfs-egress-hardening) (owning stack: backend)
- [Retry classification](../../backend/docs/retry-classification.md)
- [Contract interface](../../contracts/amana_escrow/INTERFACE.md) (owning stack: contracts)
- [Mediator dispute review](./mediator-dispute-review.md)
- [Escrow lifecycle](../escrow-lifecycle.md)
