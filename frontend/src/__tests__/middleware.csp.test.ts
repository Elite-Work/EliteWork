/**
 * @jest-environment node
 */
import { NextRequest } from "next/server";
import { buildCsp, buildFrameSrc, middleware } from "../middleware";

const ORIGINAL_ENV = process.env;

beforeEach(() => {
  process.env = { ...ORIGINAL_ENV };
  delete process.env.CSP_REPORT_ONLY;
  delete process.env.CSP_ENFORCE;
  delete process.env.WALLET_FRAME_ALLOWLIST;
  delete process.env.NEXT_PUBLIC_API_URL;
  delete process.env.NEXT_PUBLIC_STELLAR_RPC_URL;
});

afterAll(() => {
  process.env = ORIGINAL_ENV;
});

function run(path = "/trades") {
  return middleware(new NextRequest(`https://amana.example${path}`));
}

describe("frontend CSP middleware (#814)", () => {
  it("enforces a restrictive Content-Security-Policy by default", () => {
    const res = run();

    const csp = res.headers.get("content-security-policy");
    expect(csp).toBeTruthy();
    expect(res.headers.get("content-security-policy-report-only")).toBeNull();
  });

  it("sends denial directives and blocks broad script sources", () => {
    const res = run();
    const csp = res.headers.get("content-security-policy")!;

    expect(csp).toContain("default-src 'self'");
    expect(csp).toContain("object-src 'none'");
    expect(csp).toContain("base-uri 'self'");
    expect(csp).toContain("form-action 'self'");
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).toContain("script-src-attr 'none'");
    expect(csp).toContain("worker-src 'self'");
    expect(csp).toMatch(/script-src 'self' 'nonce-[A-Za-z0-9+/=]+' 'strict-dynamic'/);
    expect(csp).not.toMatch(/script-src[^;]*https:/);
    expect(csp).not.toMatch(/script-src[^;]*unsafe-inline/);
    expect(csp).not.toMatch(/script-src[^;]*unsafe-eval/);
  });

  it("generates a fresh nonce per request and forwards it to the app", () => {
    const first = run();
    const second = run();
    const nonceA = first.headers.get("x-nonce");
    const nonceB = second.headers.get("x-nonce");

    expect(nonceA).toBeTruthy();
    expect(nonceB).toBeTruthy();
    expect(nonceA).not.toBe(nonceB);
    expect(first.headers.get("content-security-policy")).toContain(`'nonce-${nonceA}'`);
    expect(second.headers.get("content-security-policy")).toContain(`'nonce-${nonceB}'`);
  });

  it.each(["/", "/trades", "/trades/123", "/evidence/bafy", "/api/csp-report", "/settings"])(
    "applies the policy to %s",
    (path) => {
      const res = run(path);
      expect(res.headers.get("content-security-policy")).toBeTruthy();
      expect(res.headers.get("x-content-type-options")).toBe("nosniff");
      expect(res.headers.get("x-frame-options")).toBe("DENY");
      expect(res.headers.get("referrer-policy")).toBe("strict-origin-when-cross-origin");
    },
  );

  it("only downgrades to report-only with an explicit CSP_REPORT_ONLY=true", () => {
    process.env.CSP_REPORT_ONLY = "true";
    const reportOnly = run();
    expect(reportOnly.headers.get("content-security-policy")).toBeNull();
    expect(reportOnly.headers.get("content-security-policy-report-only")).toBeTruthy();
  });

  it("ignores legacy CSP_ENFORCE=false so the policy cannot be silently disabled", () => {
    process.env.CSP_ENFORCE = "false";
    const res = run();
    expect(res.headers.get("content-security-policy")).toBeTruthy();
    expect(res.headers.get("content-security-policy-report-only")).toBeNull();
  });

  it("allows connect-src only for configured API/RPC origins and self", () => {
    process.env.NEXT_PUBLIC_API_URL = "https://api.amana.example/v1";
    process.env.NEXT_PUBLIC_STELLAR_RPC_URL = "https://soroban-rpc.example";

    const res = run();
    const csp = res.headers.get("content-security-policy")!;
    expect(csp).toContain(
      "connect-src 'self' https://api.amana.example https://soroban-rpc.example wss://api.amana.example wss://soroban-rpc.example",
    );
    expect(csp).not.toContain("https://evil.example");
  });

  it("rejects malformed or credentialed connect-src origins", () => {
    process.env.NEXT_PUBLIC_API_URL = "javascript:alert(1)";
    process.env.NEXT_PUBLIC_STELLAR_RPC_URL = "https://user:pass@rpc.example";

    const csp = run().headers.get("content-security-policy")!;
    expect(csp).toContain("connect-src 'self'");
    expect(csp).not.toContain("javascript:");
    expect(csp).not.toContain("user:pass");
  });

  describe("wallet frame allowlist", () => {
    it("accepts valid bare origins", () => {
      process.env.WALLET_FRAME_ALLOWLIST =
        "https://wallet.example, https://sign.example:8443/";

      expect(buildFrameSrc()).toBe("'self' https://wallet.example https://sign.example:8443");
    });

    it.each([
      "https://wallet.example/path",
      "https://wallet.example?x=1",
      "https://wallet.example#frag",
      "https://user:pass@wallet.example",
      "javascript:alert(1)",
      "data:text/html,x",
      "*",
      "not a url",
    ])("ignores unsafe allowlist entry %s", (entry) => {
      process.env.WALLET_FRAME_ALLOWLIST = entry;
      expect(buildFrameSrc()).toBe("'self'");
    });

    it("does not include attacker-controlled values in the header", () => {
      process.env.WALLET_FRAME_ALLOWLIST =
        "https://wallet.example; script-src https://evil.example,*";

      const csp = run().headers.get("content-security-policy")!;
      expect(csp).toContain("frame-src 'self'");
      expect(csp).not.toContain("evil.example");
      expect(csp).not.toContain(",*");
    });
  });

  it("builds a policy with a non-empty nonce and report sink", () => {
    const csp = buildCsp("abc123");
    expect(csp).toContain("'nonce-abc123'");
    expect(csp).toContain("report-uri /api/csp-report");
    expect(csp).toContain("upgrade-insecure-requests");
  });
});
