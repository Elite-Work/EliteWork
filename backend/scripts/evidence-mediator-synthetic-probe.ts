/**
 * evidence-mediator-synthetic-probe.ts
 *
 * Synthetic probe covering the evidence retrieval and mediator review workflow
 * against a live staging deployment:
 *   1. auth: mediator challenge/verify (POST /auth/challenge, POST /auth/verify)
 *   2. disputes: list mediator queue (GET /disputes?status=OPEN&limit=10)
 *   3. evidence: list trade evidence metadata (GET /trades/:id/evidence)
 *   4. evidence: stream IPFS range chunk (GET /evidence/:cid/stream, Range: bytes=0-1023)
 *   5. mediator: optional transition check (POST /disputes/:id/transition) when
 *      SYNTHETIC_PROBE_MUTATE_TRANSITION=true
 *
 * Privacy: never logs or emits participant wallet addresses, emails, or raw
 * evidence bytes in stdout, JSONL output, or alert webhook payloads.
 *
 * See docs/synthetic-probes-policy.md#evidence-retrieval-and-mediator-review-probe
 * for thresholds, ownership, and failure triage.
 */

import { appendFileSync } from "fs";
import crypto from "crypto";
import * as StellarSdk from "@stellar/stellar-sdk";

export type StepCategory = "infra" | "app";

export interface ProbeStepResult {
  step: string;
  ok: boolean;
  durationMs: number;
  category?: StepCategory;
  error?: string;
}

export interface EvidenceMediatorProbeThresholds {
  disputeListMaxMs: number;
  evidenceListMaxMs: number;
  evidenceStreamMaxMs: number;
}

export const DEFAULT_THRESHOLDS: EvidenceMediatorProbeThresholds = {
  disputeListMaxMs: 2_000,
  evidenceListMaxMs: 2_000,
  evidenceStreamMaxMs: 5_000,
};

export interface EvidenceMediatorProbeConfig {
  stagingUrl: string;
  mediatorSecret: string;
  disputedTradeId?: string;
  mutateTransition?: boolean;
  resultsFile?: string;
  alertWebhookUrl?: string;
  thresholds?: Partial<EvidenceMediatorProbeThresholds>;
  fetchImpl?: typeof fetch;
}

export interface EvidenceMediatorProbeSummary {
  runAt: string;
  probe: "evidence_mediator_review";
  target: string;
  ok: boolean;
  steps: ProbeStepResult[];
}

const SENSITIVE_PATTERN =
  /([A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}|G[A-Z2-7]{55}|S[A-Z2-7]{55}|Bearer\s+[A-Za-z0-9._-]+)/gi;

/** Scrub any accidental wallet addresses, secrets, emails, or bearer tokens. */
export function sanitizeErrorMessage(message: string): string {
  return message.replace(SENSITIVE_PATTERN, "[REDACTED]");
}

async function authenticateMediator(
  stagingUrl: string,
  keypair: StellarSdk.Keypair,
  fetchFn: typeof fetch,
): Promise<string> {
  const challengeRes = await fetchFn(`${stagingUrl}/auth/challenge`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ walletAddress: keypair.publicKey() }),
  });
  if (!challengeRes.ok) {
    throw new Error(`/auth/challenge returned HTTP ${challengeRes.status}`);
  }
  const { challenge } = (await challengeRes.json()) as { challenge: string };

  const signature = keypair
    .sign(Buffer.from(challenge, "utf8"))
    .toString("base64");

  const verifyRes = await fetchFn(`${stagingUrl}/auth/verify`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      walletAddress: keypair.publicKey(),
      signedChallenge: signature,
    }),
  });
  if (!verifyRes.ok) {
    throw new Error(`/auth/verify returned HTTP ${verifyRes.status}`);
  }
  const { token } = (await verifyRes.json()) as { token: string };
  if (!token) {
    throw new Error("/auth/verify did not return a session token");
  }
  return token;
}

export async function runEvidenceMediatorProbe(
  config: EvidenceMediatorProbeConfig,
): Promise<EvidenceMediatorProbeSummary> {
  const fetchFn = config.fetchImpl ?? fetch;
  const thresholds: EvidenceMediatorProbeThresholds = {
    ...DEFAULT_THRESHOLDS,
    ...config.thresholds,
  };
  const mediatorKeypair = StellarSdk.Keypair.fromSecret(config.mediatorSecret);
  const steps: ProbeStepResult[] = [];

  async function runStep<T>(
    name: string,
    category: StepCategory,
    fn: () => Promise<T>,
    maxDurationMs?: number,
  ): Promise<T> {
    const start = performance.now();
    try {
      const value = await fn();
      const durationMs = Math.round(performance.now() - start);
      if (maxDurationMs !== undefined && durationMs > maxDurationMs) {
        throw new Error(
          `Step latency ${durationMs}ms exceeded threshold ${maxDurationMs}ms`,
        );
      }
      steps.push({ step: name, ok: true, durationMs, category });
      return value;
    } catch (error) {
      const durationMs = Math.round(performance.now() - start);
      const rawMessage = error instanceof Error ? error.message : String(error);
      steps.push({
        step: name,
        ok: false,
        durationMs,
        category,
        error: sanitizeErrorMessage(rawMessage),
      });
      throw error;
    }
  }

  try {
    const mediatorToken = await runStep(
      "auth: mediator challenge/verify",
      "infra",
      () => authenticateMediator(config.stagingUrl, mediatorKeypair, fetchFn),
    );

    const targetTradeId = await runStep(
      "disputes: list mediator queue",
      "app",
      async () => {
        const res = await fetchFn(
          `${config.stagingUrl}/disputes?status=OPEN&limit=10`,
          {
            headers: { Authorization: `Bearer ${mediatorToken}` },
          },
        );
        if (!res.ok) {
          throw new Error(`GET /disputes returned HTTP ${res.status}`);
        }
        const body = (await res.json()) as {
          disputes?: Array<{ tradeId?: string; id?: string }>;
          data?: Array<{ tradeId?: string; id?: string }>;
          items?: Array<{ tradeId?: string; id?: string }>;
        };
        const list = body.disputes ?? body.data ?? body.items ?? [];
        const resolvedId =
          config.disputedTradeId ?? list[0]?.tradeId ?? list[0]?.id;
        if (!resolvedId) {
          throw new Error(
            "No OPEN disputed trade available for evidence probe (set SYNTHETIC_PROBE_DISPUTED_TRADE_ID or seed staging)",
          );
        }
        return resolvedId;
      },
      thresholds.disputeListMaxMs,
    );

    const evidenceCid = await runStep(
      "evidence: list trade evidence metadata",
      "app",
      async () => {
        const res = await fetchFn(
          `${config.stagingUrl}/trades/${encodeURIComponent(targetTradeId)}/evidence`,
          {
            headers: { Authorization: `Bearer ${mediatorToken}` },
          },
        );
        if (!res.ok) {
          throw new Error(
            `GET /trades/:id/evidence returned HTTP ${res.status}`,
          );
        }
        const body = (await res.json()) as {
          evidence?: Array<{ cid?: string; ipfsCid?: string }>;
          items?: Array<{ cid?: string; ipfsCid?: string }>;
        };
        const records = body.evidence ?? body.items ?? [];
        const cid = records[0]?.cid ?? records[0]?.ipfsCid;
        if (!cid) {
          throw new Error(
            "Disputed trade returned zero evidence records with a valid CID",
          );
        }
        return cid;
      },
      thresholds.evidenceListMaxMs,
    );

    await runStep(
      "evidence: stream IPFS range chunk",
      "infra",
      async () => {
        const res = await fetchFn(
          `${config.stagingUrl}/evidence/${encodeURIComponent(evidenceCid)}/stream`,
          {
            headers: {
              Authorization: `Bearer ${mediatorToken}`,
              Range: "bytes=0-1023",
            },
          },
        );
        if (res.status !== 200 && res.status !== 206) {
          throw new Error(
            `GET /evidence/:cid/stream returned HTTP ${res.status}`,
          );
        }
        const acceptRanges = res.headers.get("accept-ranges");
        if (acceptRanges && acceptRanges.toLowerCase() !== "bytes") {
          throw new Error(
            `Unexpected accept-ranges header value: ${acceptRanges}`,
          );
        }
      },
      thresholds.evidenceStreamMaxMs,
    );

    if (config.mutateTransition) {
      await runStep("mediator: transition dispute to UNDER_REVIEW", "app", async () => {
        const res = await fetchFn(
          `${config.stagingUrl}/disputes/${encodeURIComponent(targetTradeId)}/transition`,
          {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              Authorization: `Bearer ${mediatorToken}`,
              "Idempotency-Key": `synthetic-mediator-probe-${crypto.randomUUID()}`,
            },
            body: JSON.stringify({ status: "UNDER_REVIEW" }),
          },
        );
        if (!res.ok) {
          throw new Error(
            `POST /disputes/:id/transition returned HTTP ${res.status}`,
          );
        }
      });
    }
  } catch {
    // Error is already captured in `steps` with sanitized message.
  }

  return {
    runAt: new Date().toISOString(),
    probe: "evidence_mediator_review",
    target: config.stagingUrl,
    ok: steps.length > 0 && steps.every((s) => s.ok),
    steps,
  };
}

async function notifyAlertWebhook(
  webhookUrl: string,
  target: string,
  failed: ProbeStepResult,
): Promise<void> {
  try {
    await fetch(webhookUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        type: "evidence_mediator_probe_failure",
        severity: "critical",
        timestamp: new Date().toISOString(),
        message: `Evidence & mediator review synthetic probe failed at step "${failed.step}"`,
        details: {
          step: failed.step,
          category: failed.category,
          durationMs: failed.durationMs,
          error: failed.error ? sanitizeErrorMessage(failed.error) : undefined,
          target,
        },
      }),
    });
  } catch (error) {
    console.error(
      "Failed to notify alert webhook directly (non-fatal):",
      error instanceof Error ? sanitizeErrorMessage(error.message) : "unknown",
    );
  }
}

async function main(): Promise<void> {
  const stagingUrl =
    process.env.STAGING_URL ||
    process.env.BACKEND_URL ||
    "http://localhost:4000";
  const mediatorSecret = process.env.SYNTHETIC_PROBE_MEDIATOR_SECRET;
  const resultsFile =
    process.env.EVIDENCE_PROBE_RESULTS_FILE ||
    "evidence-mediator-probe-results.jsonl";

  if (!mediatorSecret) {
    console.error(
      "SYNTHETIC_PROBE_MEDIATOR_SECRET must be set (dedicated low-privilege staging mediator account — see docs/synthetic-probes-policy.md).",
    );
    process.exit(1);
  }

  console.log("===============================================================");
  console.log("  Amana — Evidence Retrieval & Mediator Review Synthetic Probe");
  console.log("===============================================================");
  console.log(`Target: ${stagingUrl}`);
  console.log("");

  const summary = await runEvidenceMediatorProbe({
    stagingUrl,
    mediatorSecret,
    disputedTradeId: process.env.SYNTHETIC_PROBE_DISPUTED_TRADE_ID,
    mutateTransition: process.env.SYNTHETIC_PROBE_MUTATE_TRANSITION === "true",
    resultsFile,
    alertWebhookUrl: process.env.ALERT_WEBHOOK_URL,
  });

  for (const s of summary.steps) {
    if (s.ok) {
      console.log(`  ✓ ${s.step} (${s.durationMs}ms)`);
    } else {
      console.error(`  ✗ ${s.step} (${s.durationMs}ms): ${s.error}`);
    }
  }

  try {
    appendFileSync(resultsFile, JSON.stringify(summary) + "\n");
  } catch (error) {
    console.error(
      `Could not write results log to ${resultsFile} (non-fatal):`,
      error instanceof Error ? error.message : String(error),
    );
  }

  if (!summary.ok) {
    const failed = summary.steps.find((s) => !s.ok);
    console.error("");
    console.error(
      "🚨 [SYNTHETIC PROBE ALERT] Evidence & mediator review probe failed!",
    );
    if (failed && process.env.ALERT_WEBHOOK_URL) {
      await notifyAlertWebhook(
        process.env.ALERT_WEBHOOK_URL,
        stagingUrl,
        failed,
      );
    }
    process.exit(1);
  }

  console.log("");
  console.log("All evidence retrieval and mediator review probe steps passed.");
  process.exit(0);
}

if (require.main === module) {
  void main();
}
