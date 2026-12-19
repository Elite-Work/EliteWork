/**
 * Deterministic unit and CLI tests for scripts/publish-staging-smoke-artifacts.mjs
 * (Issue #831).
 */

import { execFileSync } from "node:child_process";
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import {
  buildStagingSmokeArtifacts,
  sanitizeLogText,
  verifyStagingSmokeArtifacts,
  writeStagingSmokeArtifacts,
} from "../publish-staging-smoke-artifacts.mjs";

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = join(__dirname, "..", "..");
const SCRIPT = join(
  ROOT_DIR,
  "scripts",
  "publish-staging-smoke-artifacts.mjs",
);

const PASSING_VALIDATE_LOG = `
═══════════════════════════════════════════════════════════════
  Amana — Staging Validation Checks
═══════════════════════════════════════════════════════════════

[1] Database connectivity
  ✓ Connected to staging postgres

[2] Schema health
  ✓ User table exists
  ✓ Trade table exists
  ✓ Dispute table exists

[3] Seed data
  ✓ At least 5 users seeded (count=8, min=5)
  ✓ At least 8 trades seeded (count=12, min=8)

[4] Trade status coverage
  ✓ At least 1 trade with status=CREATED
  ✓ At least 1 trade with status=FUNDED

[5] Dispute status coverage
  ✓ At least 1 dispute with status=OPEN

[6] Referential integrity
  ✓ No orphaned disputes
  ✓ No orphaned goals

[7] Admin route smoke test
  ✓ Admin route smoke test passed

═══════════════════════════════════════════════════════════════
  Results: 12 passed, 0 failed
═══════════════════════════════════════════════════════════════
`;

const PASSING_ADMIN_LOG = `
===============================================================
  Amana — Staging Admin Route Smoke Test
===============================================================
Target Base URL: http://localhost:4000

[1/4] Checking admin route health endpoint (/health)...
  ✓ Health endpoint responded HTTP 200 with active admin status

[2/4] Verifying unauthenticated request to /api/admin/audit returns HTTP 401...
  ✓ Unauthenticated access correctly rejected with HTTP 401 Unauthorized

[3/4] Verifying invalid/non-admin auth token to /api/admin/audit returns HTTP 401 or 403...
  ✓ Non-admin token correctly rejected with HTTP 401

[4/4] Verifying readiness health path (/health/ready)...
  ✓ Admin readiness path responded with status code HTTP 200

===============================================================
  Staging Admin Smoke Test Results: 4 passed, 0 failed
===============================================================
`;

const RUN_META = {
  environment: "staging",
  gitSha: "0123456789abcdef",
  runAttempt: "2",
  runId: "987654321",
  workflow: "Staging Deploy",
};

describe("publish-staging-smoke-artifacts.mjs (#831)", () => {
  it("produces byte-for-byte deterministic artifacts across repeated runs", () => {
    const first = buildStagingSmokeArtifacts({
      validateLog: PASSING_VALIDATE_LOG,
      adminLog: PASSING_ADMIN_LOG,
      runMeta: RUN_META,
    });
    const second = buildStagingSmokeArtifacts({
      validateLog: PASSING_VALIDATE_LOG,
      adminLog: PASSING_ADMIN_LOG,
      runMeta: RUN_META,
    });

    expect(first.ok).toBe(true);
    expect(first.artifactName).toBe(
      "staging-smoke-artifacts-run-987654321-attempt-2",
    );
    expect(first.report.summary).toEqual({
      totalChecks: 16,
      passedChecks: 16,
      failedChecks: 0,
    });
    expect(first.files["smoke-test-report.json"]).toBe(
      second.files["smoke-test-report.json"],
    );
    expect(first.files["smoke-test-summary.md"]).toBe(
      second.files["smoke-test-summary.md"],
    );
    expect(first.files["manifest.json"]).toBe(second.files["manifest.json"]);
    expect(first.report.reportSha256).toBe(second.report.reportSha256);
  });

  it("fails with actionable diagnostics when a validation or admin smoke check fails", () => {
    const failedValidate = PASSING_VALIDATE_LOG.replace(
      "  ✓ No orphaned disputes",
      "  ✗ No orphaned disputes  (expected: 0, got: 3)",
    );
    const failedAdmin = PASSING_ADMIN_LOG.replace(
      "  ✓ Unauthenticated access correctly rejected with HTTP 401 Unauthorized",
      "  ✗ Unauthenticated access failed: expected HTTP 401, got HTTP 200",
    );

    const bundle = buildStagingSmokeArtifacts({
      validateLog: failedValidate,
      adminLog: failedAdmin,
      runMeta: RUN_META,
    });

    expect(bundle.ok).toBe(false);
    expect(bundle.report.status).toBe("failed");
    expect(bundle.report.summary.failedChecks).toBe(2);
    expect(bundle.report.diagnostics.join("\n")).toContain(
      "No orphaned disputes",
    );
    expect(bundle.report.diagnostics.join("\n")).toContain(
      "expected HTTP 401, got HTTP 200",
    );
  });

  it("fails when required validation sections or admin checks are missing", () => {
    const truncatedValidate = `
[1] Database connectivity
  ✓ Connected to staging postgres
`;
    const truncatedAdmin = `
[1/4] Checking admin route health endpoint (/health)...
  ✓ Health endpoint responded HTTP 200
`;

    const bundle = buildStagingSmokeArtifacts({
      validateLog: truncatedValidate,
      adminLog: truncatedAdmin,
      runMeta: RUN_META,
    });

    expect(bundle.ok).toBe(false);
    expect(bundle.report.diagnostics.join("\n")).toContain("Schema health");
    expect(bundle.report.diagnostics.join("\n")).toContain("[2/4]");
    expect(bundle.report.diagnostics.join("\n")).toContain("[4/4]");
  });

  it("redacts credentials from Postgres URLs, Bearer tokens, and secret assignments", () => {
    const raw =
      "Cannot connect to postgresql://postgres:super-secret-pw@localhost:5434/amana_staging with Authorization: Bearer eyJhbGciOiJIUzI1NiJ9 and ADMIN_SECRET_KEY=my-admin-secret";
    const sanitized = sanitizeLogText(raw);
    expect(sanitized).not.toContain("super-secret-pw");
    expect(sanitized).not.toContain("eyJhbGciOiJIUzI1NiJ9");
    expect(sanitized).not.toContain("my-admin-secret");
    expect(sanitized).toContain("postgresql://postgres:***@localhost:5434");
    expect(sanitized).toContain("Bearer ***");
    expect(sanitized).toContain("ADMIN_SECRET_KEY=***");
  });

  describe("manifest verification & CLI", () => {
    let tmpDir;

    beforeEach(() => {
      tmpDir = mkdtempSync(join(tmpdir(), "staging-smoke-artifacts-"));
    });

    afterEach(() => {
      if (tmpDir && existsSync(tmpDir)) {
        rmSync(tmpDir, { recursive: true, force: true });
      }
    });

    it("passes node --check (no syntax errors)", () => {
      expect(() => {
        execFileSync("node", ["--check", SCRIPT], { stdio: "pipe" });
      }).not.toThrow();
    });

    it("verifies intact artifacts and detects tampered files", () => {
      const outDir = join(tmpDir, "artifacts");
      const bundle = buildStagingSmokeArtifacts({
        validateLog: PASSING_VALIDATE_LOG,
        adminLog: PASSING_ADMIN_LOG,
        runMeta: RUN_META,
      });
      writeStagingSmokeArtifacts(outDir, bundle);

      const intact = verifyStagingSmokeArtifacts(outDir);
      expect(intact.ok).toBe(true);

      // Tamper with smoke-test-summary.md
      writeFileSync(
        join(outDir, "smoke-test-summary.md"),
        "tampered content\n",
        "utf8",
      );
      const tampered = verifyStagingSmokeArtifacts(outDir);
      expect(tampered.ok).toBe(false);
      expect(tampered.diagnostics.join("\n")).toContain("SHA-256 digest mismatch");
    });

    it("publishes artifacts, updates GITHUB_STEP_SUMMARY, and passes --verify via CLI", () => {
      const validatePath = join(tmpDir, "validate.log");
      const adminPath = join(tmpDir, "admin.log");
      const outDir = join(tmpDir, "out");
      const stepSummary = join(tmpDir, "step-summary.md");

      writeFileSync(validatePath, PASSING_VALIDATE_LOG, "utf8");
      writeFileSync(adminPath, PASSING_ADMIN_LOG, "utf8");

      const stdout = execFileSync(
        "node",
        [
          SCRIPT,
          "--validate-log",
          validatePath,
          "--admin-log",
          adminPath,
          "--output-dir",
          outDir,
          "--run-id",
          "42",
          "--run-attempt",
          "1",
          "--git-sha",
          "deadbeef",
        ],
        {
          encoding: "utf8",
          env: { ...process.env, GITHUB_STEP_SUMMARY: stepSummary },
        },
      );

      expect(stdout).toContain("[staging-smoke-artifacts] OK");
      expect(readFileSync(stepSummary, "utf8")).toContain(
        "## Staging Smoke-Test Artifacts Summary",
      );

      const verifyOut = execFileSync("node", [SCRIPT, "--verify", outDir], {
        encoding: "utf8",
      });
      expect(verifyOut).toContain("[staging-smoke-artifacts] VERIFY OK");
    });

    it("exits 1 while still writing failure artifacts when logs are missing", () => {
      const outDir = join(tmpDir, "out-fail");
      let status = 0;
      let stderr = "";
      try {
        execFileSync(
          "node",
          [
            SCRIPT,
            "--validate-log",
            join(tmpDir, "nonexistent-validate.log"),
            "--admin-log",
            join(tmpDir, "nonexistent-admin.log"),
            "--output-dir",
            outDir,
            "--no-step-summary",
          ],
          { stdio: "pipe" },
        );
      } catch (err) {
        status = err.status;
        stderr = err.stderr?.toString() ?? "";
      }

      expect(status).toBe(1);
      expect(stderr).toContain("[staging-smoke-artifacts] FAILED");
      expect(existsSync(join(outDir, "manifest.json"))).toBe(true);
      expect(existsSync(join(outDir, "smoke-test-report.json"))).toBe(true);
      expect(verifyStagingSmokeArtifacts(outDir).ok).toBe(true);
    });

    it("is wired into .github/workflows/staging.yml with per-run artifact upload", () => {
      const stagingYml = readFileSync(
        join(ROOT_DIR, ".github", "workflows", "staging.yml"),
        "utf8",
      );
      expect(stagingYml).toContain("scripts/publish-staging-smoke-artifacts.mjs");
      expect(stagingYml).toContain("--verify");
      expect(stagingYml).toContain("actions/upload-artifact@v4");
      expect(stagingYml).toContain(
        "staging-smoke-artifacts-run-${{ github.run_id }}-attempt-${{ github.run_attempt }}",
      );
    });
  });
});
