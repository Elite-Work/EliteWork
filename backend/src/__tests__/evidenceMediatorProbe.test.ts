import * as StellarSdk from "@stellar/stellar-sdk";
import {
  runEvidenceMediatorProbe,
  sanitizeErrorMessage,
} from "../../scripts/evidence-mediator-synthetic-probe";

describe("evidence-mediator-synthetic-probe (#848)", () => {
  const mediatorKeypair = StellarSdk.Keypair.random();

  function jsonResponse(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
    return {
      ok: status >= 200 && status < 300,
      status,
      headers: {
        get: (name: string) => headers[name.toLowerCase()] ?? null,
      },
      json: async () => body,
    } as unknown as Response;
  }

  it("passes all steps for a healthy mediator queue and IPFS range stream", async () => {
    const fetchMock = jest.fn(async (url: string | URL | Request) => {
      const target = String(url);
      if (target.endsWith("/auth/challenge")) {
        return jsonResponse({ challenge: "probe-challenge-123" });
      }
      if (target.endsWith("/auth/verify")) {
        return jsonResponse({ token: "jwt-probe-token" });
      }
      if (target.includes("/disputes?status=OPEN")) {
        return jsonResponse({ disputes: [{ tradeId: "trade-disputed-1" }] });
      }
      if (target.endsWith("/trades/trade-disputed-1/evidence")) {
        return jsonResponse({ evidence: [{ cid: "bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi" }] });
      }
      if (target.includes("/evidence/") && target.endsWith("/stream")) {
        return jsonResponse({}, 206, { "accept-ranges": "bytes" });
      }
      return jsonResponse({ error: "unexpected" }, 404);
    }) as unknown as typeof fetch;

    const summary = await runEvidenceMediatorProbe({
      stagingUrl: "https://staging.example.com",
      mediatorSecret: mediatorKeypair.secret(),
      fetchImpl: fetchMock,
    });

    expect(summary.ok).toBe(true);
    expect(summary.probe).toBe("evidence_mediator_review");
    expect(summary.steps.map((s) => s.step)).toEqual([
      "auth: mediator challenge/verify",
      "disputes: list mediator queue",
      "evidence: list trade evidence metadata",
      "evidence: stream IPFS range chunk",
    ]);
    expect(summary.steps.every((s) => s.ok)).toBe(true);
  });

  it("categorizes IPFS stream failures as infra and scrubs sensitive tokens/addresses", async () => {
    const fetchMock = jest.fn(async (url: string | URL | Request) => {
      const target = String(url);
      if (target.endsWith("/auth/challenge")) {
        return jsonResponse({ challenge: "probe-challenge-123" });
      }
      if (target.endsWith("/auth/verify")) {
        return jsonResponse({ token: "jwt-probe-token" });
      }
      if (target.includes("/disputes?status=OPEN")) {
        return jsonResponse({ disputes: [{ tradeId: "trade-disputed-1" }] });
      }
      if (target.endsWith("/trades/trade-disputed-1/evidence")) {
        return jsonResponse({ evidence: [{ cid: "bafy-test-cid" }] });
      }
      if (target.includes("/evidence/") && target.endsWith("/stream")) {
        return jsonResponse({ error: "gateway timeout" }, 504);
      }
      return jsonResponse({}, 404);
    }) as unknown as typeof fetch;

    const summary = await runEvidenceMediatorProbe({
      stagingUrl: "https://staging.example.com",
      mediatorSecret: mediatorKeypair.secret(),
      fetchImpl: fetchMock,
    });

    expect(summary.ok).toBe(false);
    const failed = summary.steps.find((s) => !s.ok);
    expect(failed?.step).toBe("evidence: stream IPFS range chunk");
    expect(failed?.category).toBe("infra");
    expect(failed?.error).toContain("HTTP 504");
  });

  it("redacts emails, Stellar keys, and bearer tokens from error messages", () => {
    const raw = `Denied for mediator@example.com wallet ${mediatorKeypair.publicKey()} Bearer secret.jwt.token`;
    const sanitized = sanitizeErrorMessage(raw);
    expect(sanitized).not.toContain("mediator@example.com");
    expect(sanitized).not.toContain(mediatorKeypair.publicKey());
    expect(sanitized).not.toContain("secret.jwt.token");
    expect(sanitized).toContain("[REDACTED]");
  });
});
