# IPFS Evidence Retrieval Availability Runbook

Use this runbook when Prometheus alerts fire from
[`infra/prometheus/ipfs-evidence-availability-rules.yml`](../../infra/prometheus/ipfs-evidence-availability-rules.yml)
for evidence retrieval degradation (`GET /evidence/:cid/stream`). For Pinata
upload/pinning failures (`POST /evidence/video`), use
[failed-pod-pinning.md](./failed-pod-pinning.md).

## Why Retrieval Is Monitored Separately from Pinning

Pinning (`IPFSService.uploadFile` -> Pinata API) and retrieval
(`EvidenceService.streamFromIPFS` -> configured `IPFS_GATEWAY_URLS` with
per-gateway circuit breaker and range-stream idle timeout) fail independently:

- Pinata can accept pins (`ipfs:pinning_availability:ratio5m == 1`) while the
  configured gateway CDN drops connections, stalls mid-stream, or returns 5xx.
- Separating `ipfs_evidence_retrieval_requests_total` from
  `ipfs_pinning_requests_total` ensures mediator dispute review outages page
  immediately instead of being masked by healthy upload metrics.

## Ownership and Escalation

| Role | Responsibility |
| --- | --- |
| **Primary Owner** | Platform Storage & Media On-Call (`platform-storage-oncall`) |
| **Secondary Owner** | Backend Reliability Lead |
| **Escalation** | Incident Commander (see [incident-response.md](./incident-response.md#escalation-matrix)) |

## Signals and Thresholds

| Alert | Condition | Duration | Routing | Meaning |
| --- | --- | --- | --- | --- |
| `IPFSEvidenceRetrievalAvailabilityWarning` | `ipfs:evidence_retrieval_availability:ratio5m < 0.99` | `5m` | `ticket` | Elevated gateway errors, header timeouts, or mid-stream stalls |
| `IPFSEvidenceRetrievalAvailabilityCritical` | `ipfs:evidence_retrieval_availability:ratio5m < 0.95` | `2m` | `page` | Severe retrieval outage blocking dispute review |
| `IPFSEvidenceRetrievalDegradedWhilePinningHealthy` | Retrieval `< 0.98` while pinning `>= 0.99` (or idle) | `5m` | `ticket` | Fault isolated to gateway/CDN layer rather than Pinata upload |
| `IPFSPinningAvailabilityWarning` | `ipfs:pinning_availability:ratio5m < 0.98` | `5m` | `ticket` | Pinata upload/pinning degraded (see [failed-pod-pinning.md](./failed-pod-pinning.md)) |

## Privacy and Telemetry Hygiene

- Retrieval and pinning metrics (`ipfs_evidence_retrieval_requests_total`,
  `ipfs_evidence_retrieval_duration_ms`, `ipfs_pinning_requests_total`,
  `ipfs_pinning_duration_ms`) carry only low-cardinality `outcome` and `phase`
  (`headers` / `body`) labels.
- Never attach CIDs, trade IDs, filenames, wallet addresses, or user emails to
  metric labels or alert annotations.

## Triage Steps

1. **Confirm retrieval vs. pinning split in Grafana/Prometheus**:
   - Compare `ipfs:evidence_retrieval_availability:ratio5m` against
     `ipfs:pinning_availability:ratio5m`.
   - Break down failures by `outcome` (`timeout`, `circuit_open`,
     `gateway_error`) and `phase` (`headers` vs `body`).
2. **Check gateway failover configuration and circuit state**:
   - Inspect `IPFS_GATEWAY_URLS` and `IPFS_GATEWAY_ALLOWLIST` in the deployment
     ConfigMap (`infra/k8s/configmap.yaml`).
   - Check backend logs for `[EvidenceService] IPFS gateway request failed` or
     `IPFS gateway stopped sending data mid-stream`.
3. **Mitigate**:
   - Reorder `IPFS_GATEWAY_URLS` so a healthy allowlisted fallback gateway is
     first, then roll backend pods (`kubectl rollout restart deployment/backend`).
   - If `phase="headers"` timeouts dominate on healthy gateways, review
     `IPFS_STREAM_TIMEOUT_MS` and `IPFS_STREAM_TOTAL_TIMEOUT_MS`.
   - If `phase="body"` stalls dominate, check upstream CDN throttling and
     `IPFS_STREAM_IDLE_TIMEOUT_MS`.
   - Run the staging evidence-mediator synthetic probe
     (`docs/synthetic-probes-policy.md#evidence-retrieval-and-mediator-review-probe`)
     to verify end-to-end range streaming recovery.
