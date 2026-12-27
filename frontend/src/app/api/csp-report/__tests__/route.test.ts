/**
 * @jest-environment node
 */
import { NextRequest } from "next/server";
import { POST } from "../route";

const legacyReport = {
  "csp-report": {
    "document-uri": "https://amana.example/trades/7c9e6679-7425-40de-944b-e07fc1f90ae7?wallet=GSECRET#frag",
    referrer: "https://amana.example/?token=secret",
    "violated-directive": "script-src-elem",
    "effective-directive": "script-src-elem",
    "original-policy": "default-src 'self'; script-src 'self' 'nonce-super-secret-nonce'",
    disposition: "report",
    "blocked-uri": "https://evil.example/inject.js?token=abc",
    "status-code": 200,
    "script-sample": "localStorage.getItem('secret')",
  },
};

const reportingApiPayload = [
  {
    type: "csp-violation",
    age: 12,
    url: "https://amana.example/trades",
    user_agent: "Mozilla/5.0",
    body: {
      documentURL: "https://amana.example/trades",
      effectiveDirective: "script-src-elem",
      blockedURL: "https://evil.example/inject.js",
      disposition: "report",
      statusCode: 200,
    },
  },
];

function post(body: string, contentType: string) {
  return POST(
    new NextRequest("http://localhost/api/csp-report", {
      method: "POST",
      headers: { "content-type": contentType },
      body,
    }),
  );
}

function loggedReports(warn: jest.SpyInstance) {
  return warn.mock.calls.map((call) => JSON.parse(String(call[1])));
}

describe("POST /api/csp-report", () => {
  let warn: jest.SpyInstance;

  beforeEach(() => {
    warn = jest.spyOn(console, "warn").mockImplementation(() => {});
  });

  afterEach(() => {
    warn.mockRestore();
  });

  describe("real violation payloads", () => {
    it("accepts the legacy application/csp-report shape and logs a sanitized violation", async () => {
      const res = await post(JSON.stringify(legacyReport), "application/csp-report");

      expect(res.status).toBe(204);
      expect(warn).toHaveBeenCalledTimes(1);
      expect(warn.mock.calls[0][0]).toBe("[csp-violation]");
      expect(loggedReports(warn)[0]).toEqual({
        directive: "script-src-elem",
        disposition: "report",
        blocked: "https://evil.example/inject.js",
        document: "https://amana.example/trades/:id",
        statusCode: 200,
      });
    });

    it("never logs the CSP nonce, query strings, referrer, or script sample", async () => {
      await post(JSON.stringify(legacyReport), "application/csp-report");

      const serialized = JSON.stringify(warn.mock.calls);
      expect(serialized).not.toContain("super-secret-nonce");
      expect(serialized).not.toContain("wallet=");
      expect(serialized).not.toContain("token=");
      expect(serialized).not.toContain("GSECRET");
      expect(serialized).not.toContain("localStorage");
      expect(serialized).not.toContain("referrer");
      expect(serialized).not.toContain("original-policy");
    });

    it("accepts the Reporting API application/reports+json shape and logs the report body", async () => {
      const res = await post(JSON.stringify(reportingApiPayload), "application/reports+json");

      expect(res.status).toBe(204);
      expect(warn).toHaveBeenCalledTimes(1);
      expect(loggedReports(warn)[0]).toEqual({
        directive: "script-src-elem",
        disposition: "report",
        blocked: "https://evil.example/inject.js",
        document: "https://amana.example/trades",
        statusCode: 200,
      });
    });

    it("logs every report in a batched Reporting API payload", async () => {
      const batch = [reportingApiPayload[0], reportingApiPayload[0]];
      const res = await post(JSON.stringify(batch), "application/reports+json");

      expect(res.status).toBe(204);
      expect(warn).toHaveBeenCalledTimes(2);
    });

    it("handles keyword blocked URIs and non-http schemes without leaking raw data", async () => {
      await post(
        JSON.stringify([
          { body: { effectiveDirective: "script-src-elem", blockedURL: "inline" } },
          { body: { effectiveDirective: "img-src", blockedURL: "data:text/html,<script>" } },
        ]),
        "application/reports+json",
      );

      const reports = loggedReports(warn);
      expect(reports[0].blocked).toBe("inline");
      expect(reports[1].blocked).toBe("data:");
      expect(JSON.stringify(reports)).not.toContain("<script>");
    });

    it("returns an empty body", async () => {
      const res = await post(JSON.stringify(legacyReport), "application/csp-report");
      expect(await res.text()).toBe("");
    });
  });

  describe("malformed payloads never fail the request", () => {
    it.each([
      ["truncated JSON", "{\"csp-report\": {\"blocked-uri\": ", "application/csp-report"],
      ["non-JSON text", "not json at all", "application/csp-report"],
      ["empty body", "", "application/csp-report"],
      ["JSON null", "null", "application/csp-report"],
      ["JSON string", "\"just a string\"", "application/reports+json"],
      ["JSON number", "42", "application/reports+json"],
      ["empty array", "[]", "application/reports+json"],
      ["empty object", "{}", "application/csp-report"],
      ["array containing null", "[null]", "application/reports+json"],
      ["csp-report set to null", JSON.stringify({ "csp-report": null }), "application/csp-report"],
      ["Reporting API entry without body", JSON.stringify([{ type: "csp-violation" }]), "application/reports+json"],
      ["wrong content type", JSON.stringify(legacyReport), "text/plain"],
    ])("returns 204 for %s", async (_name, body, contentType) => {
      const res = await post(body, contentType);

      expect(res.status).toBe(204);
    });

    it("logs reports preceding a bad entry in a mixed batch and still returns 204", async () => {
      const res = await post(
        JSON.stringify([reportingApiPayload[0], null]),
        "application/reports+json",
      );

      expect(res.status).toBe(204);
      expect(warn).toHaveBeenCalledTimes(1);
    });
  });
});
