# Evidence Endpoints

Evidence endpoints handle video file uploads to IPFS and retrieval of dispute
evidence. All endpoints require `Authorization: Bearer <token>` (see
[overview.md](./overview.md#authentication)) unless stated otherwise.

## Upload video evidence

`POST /evidence/video`

Uploads a video file (MP4 or WebM, max 50 MB) to IPFS and creates an
evidence record linked to a trade. The caller must be the buyer or seller
of the trade.

**Authentication:** Bearer token required.

**Request**

`Content-Type: multipart/form-data`

| Field | Type | Required | Notes |
|---|---|---|---|
| `file` | file | yes | Video file (MP4 or WebM, ≤ 50 MB) |
| `tradeId` | string (form field) | yes | UUID of the trade this evidence belongs to |

**Response `201`**

```json
{
  "evidenceId": 42,
  "cid": "bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi",
  "ipfsUrl": "https://gateway.pinata.cloud/ipfs/bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi"
}
```

| Status | Meaning |
|---|---|
| `400` | Validation failed (file type, size, or content mismatch) |
| `401` | Missing/invalid token |
| `403` | Caller is not the buyer or seller of the trade |
| `404` | Trade not found |
| `413` | File exceeds the 50 MB size limit |
| `415` | Unsupported media type — only MP4 and WebM are accepted |
| `429` | Per-wallet burst rate limit or cumulative account/cooperative upload quota exceeded |
| `502` | IPFS upload failed |
| `503` | Evidence scan service unavailable (when `EVIDENCE_SCAN_REQUIRED=true`) or quota counter unavailable |

### Validation details

1. **MIME type** — Only `video/mp4` and `video/webm` are accepted (checked
   via `Content-Type` header and magic bytes).
2. **Magic bytes** — The file content is sniffed to prevent spoofed
   `Content-Type` headers:
   - MP4: bytes 4–7 must contain `ftyp` (ISO BMFF container)
   - WebM: bytes 0–3 must be EBML header `0x1A45DFA3`
3. **Size limit** — Configured via `EVIDENCE_MAX_BYTES` (default `52428800`
   = 50 MB).
4. **Upload quotas (#817)** — Before scanning or pinning, the backend counts
   successful uploads in the rolling window
   `EVIDENCE_UPLOAD_QUOTA_WINDOW_MS` (default 24 hours) for the caller's
   account (`EVIDENCE_ACCOUNT_UPLOAD_LIMIT`, default 50) and for every
   cooperative the caller belongs to via `COOPERATIVE_MEMBERS`/
   `COOPERATIVE_ADMINS` (`EVIDENCE_COOPERATIVE_UPLOAD_LIMIT`, default 200).
   At or above a cap the request fails with `429` and `details.scope` of
   `account` or `cooperative`. The check fails closed with `503` if the count
   cannot be read; logs include only the scope/limit, never a wallet or
   cooperative identifier.
5. **Filename sanitization** — Uploaded filenames are stripped of path
   components, HTML tags, control characters, and injection punctuation before
   they reach IPFS metadata, logs, or the database.
6. **Malware scan** — If `EVIDENCE_SCAN_REQUIRED=true`, the file is scanned
   via the configured `EvidenceScanner` implementation. A failed or
   unavailable scan blocks the upload.

### Failed uploads

A failed upload is not stored or retried after the request ends. Operators should
follow the [failed PoD pinning runbook](../runbooks/failed-pod-pinning.md).

### Idempotency

Supports `Idempotency-Key` header (see [overview.md](./overview.md#idempotency)).
Replaying the same upload with the same key within 24 hours returns the
original response.

## List evidence for a trade (disputed trades only)

`GET /trades/:id/evidence`

Returns all evidence (video files and delivery manifest) for a trade that is
in `DISPUTED` status or has an associated dispute record. The caller must
be the buyer, seller, or an admin/mediator.

**Authentication:** Bearer token required.

**Path parameter**

| Name | Type | Description |
|---|---|---|
| `id` | string | Trade ID |

**Query parameters**

| Param | Type | Default | Notes |
|---|---|---|---|
| `type` | enum | — | `video` or `manifest` to filter; omit for all |
| `page` | integer | `1` | 1-indexed |
| `limit` | integer | `20` | Max `100` |

**Response `200`**

```json
{
  "items": [
    {
      "id": "video:7",
      "type": "video",
      "cid": "bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi",
      "filename": "delivery-proof.mp4",
      "mimeType": "video/mp4",
      "uploadedBy": "GCBUYER...",
      "downloadUrl": "https://gateway.pinata.cloud/ipfs/...?expires=...&signature=...&participant=gbuyer...",
      "expiresAt": "2026-07-06T12:00:00.000Z",
      "createdAt": "2026-07-05T10:30:00.000Z"
    },
    {
      "id": "manifest:3",
      "type": "manifest",
      "tradeId": "trade-dispute-001",
      "filename": "delivery-manifest.json",
      "mimeType": "application/json",
      "downloadUrl": null,
      "expiresAt": null,
      "createdAt": "2026-07-05T09:00:00.000Z"
    }
  ],
  "pagination": {
    "page": 1,
    "limit": 20,
    "total": 2,
    "totalPages": 1
  }
}
```

| Status | Meaning |
|---|---|
| `401` | Missing/invalid token |
| `403` | Caller is not a party to the trade or an admin |
| `404` | Trade not found |
| `409` | Trade is not disputed and has no dispute record (`TradeNotDisputedError`) |

### Download link security

Evidence download links are signed and bound to the authenticated participant
that requested them (`participant` is part of the HMAC-signed material). A link
copied to another wallet does not verify for that wallet. Links have a short
lifetime (default `IPFS_URL_TTL_SECONDS=300`, hard-capped at 15 minutes) and
are never issued for retention-expired evidence. The same binding applies to
the upload response's `ipfsUrl` and to links from `GET /trades/:id/evidence`.
Logs record only the CID and denial reason, never the signature or link.

### Retention and redaction

Evidence metadata is subject to a retention window (default 90 days,
configured via `EVIDENCE_METADATA_RETENTION_DAYS`). After expiration:

- `cid` and `filename` are replaced with `"redacted"`
- `uploadedBy` is replaced with `"redacted"` (except for admins)
- `url` / `downloadUrl` is set to `null`
- `retentionExpired` flag is set to `true`

Evidence is still available exactly at the end of the window and expires
immediately after it. The window is suspended while the trade is `DISPUTED` or
its dispute is `OPEN` or `UNDER_REVIEW`, so evidence stays available to the
parties and the mediator until the dispute is settled.

`EVIDENCE_METADATA_RETENTION_DAYS` must be greater than `0` (max `36500`); the
backend refuses to start otherwise. Expiry blocks access through the API. It
does not delete the record or unpin the file from IPFS.

## Stream evidence from IPFS

`GET /evidence/:cid/stream`

Proxies a video file from the IPFS gateway with HTTP Range support,
enabling video seeking in the browser. The caller must be the buyer or seller
of a trade the evidence belongs to, or a mediator/admin (validated via the
CID-to-trade mapping). The gateway is not contacted until this check passes.

**Authentication:** Bearer token required.

**Path parameter**

| Name | Type | Description |
|---|---|---|
| `cid` | string | IPFS content identifier (CIDv0 or CIDv1) |

**Headers**

| Header | Notes |
|---|---|
| `Range` | Optional. Enables partial content responses (HTTP 206) for video seeking. |

**Response**

- `200` — Full file stream (no `Range` header)
- `206` — Partial content (when `Range` header provided)
- `403` — Caller is not a party to the trade, a mediator or an admin
- `404` — No evidence record exists for this CID
- `410` — The evidence is past its [retention period](#retention-and-redaction);
  `details` carries `retentionDays` and `expiredAt`
- `502` — Upstream IPFS gateway unavailable

Refused requests are logged with the CID and reason under `[EvidenceRoute]`.

The response includes standard streaming headers:
- `Accept-Ranges: bytes`
- `Content-Type` (from upstream)
- `Content-Length` / `Content-Range` (from upstream)

### Gateway failover

The endpoint tries multiple IPFS gateways in order (configured via
`IPFS_GATEWAY_URLS` or defaults to Pinata/Cloudflare). Circuit breaker
logic skips gateways that have recently failed.

## List evidence via EvidenceService (internal)

`GET /trades/:id/evidence` (legacy, via `EvidenceService`)

The `EvidenceService.getEvidenceByTradeId` method is also exposed via the
trade evidence route at `GET /trades/:id/evidence` (see
[trade.evidence.routes.ts](../../backend/src/routes/trade.evidence.routes.ts)).
It returns a simpler format without pagination and includes retention status:

```json
{
  "evidence": [
    {
      "id": 7,
      "cid": "bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi",
      "filename": "delivery-proof.mp4",
      "mimeType": "video/mp4",
      "uploadedBy": "GCBUYER...",
      "url": "https://gateway.pinata.cloud/ipfs/...",
      "createdAt": "2026-07-05T10:30:00.000Z",
      "retentionExpired": false
    }
  ]
}
```

This endpoint is used by the dispute UI to show evidence during mediation.

## Rate limits

| Endpoint | Bucket | Window | Max requests |
|---|---|---|---|
| `POST /evidence/video` | `evidenceUpload` | 1 hour | 20 |

See [overview.md](./overview.md#rate-limits) for the envelope shape.

## Evidence-specific error codes

See [errors.md](./errors.md) for:

- `VALIDATION_ERROR` — file type, size, or content validation failed
- `AUTH_ERROR` — missing/invalid token
- `DOMAIN_ERROR` — access denied (not a party to the trade) or trade not disputed
- `INFRA_ERROR` — IPFS gateway or scanner unavailable
- `NOT_FOUND` — trade not found
- `RATE_LIMIT_EXCEEDED` — too many uploads

## Environment variables

| Variable | Default | Description |
|---|---|---|
| `EVIDENCE_MAX_BYTES` | `52428800` (50 MB) | Maximum upload size |
| `EVIDENCE_SCAN_REQUIRED` | `false` | Fail closed if scanner unavailable |
| `EVIDENCE_METADATA_RETENTION_DAYS` | `90` | Metadata retention window |
| `EVIDENCE_UPLOAD_QUOTA_WINDOW_MS` | `86400000` (24 h) | Rolling window for cumulative upload caps |
| `EVIDENCE_ACCOUNT_UPLOAD_LIMIT` | `50` | Max uploads per account per window |
| `EVIDENCE_COOPERATIVE_UPLOAD_LIMIT` | `200` | Max uploads per cooperative per window |
| `IPFS_GATEWAY_URLS` | (comma-separated) | List of IPFS gateway base URLs for failover |
| `IPFS_STREAM_TIMEOUT_MS` | `5000` | Time one gateway gets to respond |
| `IPFS_STREAM_TOTAL_TIMEOUT_MS` | `15000` | Time all gateways share to respond |
| `IPFS_STREAM_IDLE_TIMEOUT_MS` | `30000` | Longest wait for the next chunk mid-stream |
| `IPFS_UPLOAD_TIMEOUT_MS` | `10000` | Time one upload attempt gets |
| `IPFS_UPLOAD_TOTAL_TIMEOUT_MS` | `30000` | Time an upload gets including retries |
| `IPFS_URL_TTL_SECONDS` | `300` | Download link lifetime (capped at 900 seconds) |
| `IPFS_URL_SIGNING_SECRET` | (JWT_SECRET fallback) | HMAC key for participant-bound evidence links; set in production |