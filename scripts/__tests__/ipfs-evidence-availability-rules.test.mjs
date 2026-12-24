/**
 * Deterministic validation tests for infra/prometheus/ipfs-evidence-availability-rules.yml
 * and docs/runbooks/ipfs-evidence-retrieval.md (Issue #843).
 */

import { existsSync, readFileSync } from "fs";
import { dirname, join } from "path";
import { fileURLToPath } from "url";

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = join(HERE, "..", "..");
const RULES = join(
  ROOT_DIR,
  "infra",
  "prometheus",
  "ipfs-evidence-availability-rules.yml",
);
const RUNBOOK = join(ROOT_DIR, "docs", "runbooks", "ipfs-evidence-retrieval.md");
const PINNING_RUNBOOK = join(ROOT_DIR, "docs", "runbooks", "failed-pod-pinning.md");
const DASHBOARDS_DOC = join(ROOT_DIR, "docs", "dashboards.md");

describe("IPFS evidence retrieval availability Prometheus rules (#843)", () => {
  it("defines separate retrieval and pinning rules with runbook and ownership labels", () => {
    expect(existsSync(RULES)).toBe(true);
    expect(existsSync(RUNBOOK)).toBe(true);

    const yaml = readFileSync(RULES, "utf8");
    expect(yaml).toContain("record: ipfs:evidence_retrieval_availability:ratio5m");
    expect(yaml).toContain("record: ipfs:evidence_retrieval_latency_p95:ms5m");
    expect(yaml).toContain("record: ipfs:pinning_availability:ratio5m");
    expect(yaml).toContain("alert: IPFSEvidenceRetrievalAvailabilityWarning");
    expect(yaml).toContain("alert: IPFSEvidenceRetrievalAvailabilityCritical");
    expect(yaml).toContain("alert: IPFSEvidenceRetrievalDegradedWhilePinningHealthy");
    expect(yaml).toContain("alert: IPFSPinningAvailabilityWarning");
    expect(yaml).toContain("owner: platform-storage-oncall");
    expect(yaml).toContain("runbook: docs/runbooks/ipfs-evidence-retrieval.md");
  });

  it("avoids sensitive participant labels in Prometheus rules", () => {
    const yaml = readFileSync(RULES, "utf8");
    expect(yaml).not.toMatch(/wallet_?address|buyer_?address|seller_?address|email|phone/i);
  });

  it("is documented in docs/dashboards.md, its runbook, and cross-linked from pinning runbook", () => {
    const dashboards = readFileSync(DASHBOARDS_DOC, "utf8");
    const runbook = readFileSync(RUNBOOK, "utf8");
    const pinningRunbook = readFileSync(PINNING_RUNBOOK, "utf8");
    expect(dashboards).toContain("ipfs-evidence-availability-rules.yml");
    expect(runbook).toContain("IPFSEvidenceRetrievalAvailabilityWarning");
    expect(runbook).toContain("IPFSEvidenceRetrievalAvailabilityCritical");
    expect(runbook).toContain("IPFSEvidenceRetrievalDegradedWhilePinningHealthy");
    expect(runbook).toContain("platform-storage-oncall");
    expect(pinningRunbook).toContain("ipfs-evidence-retrieval.md");
  });
});
