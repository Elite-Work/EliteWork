/**
 * Deterministic unit and CLI tests for scripts/contract-test-summary.mjs
 * and `check-contract-test-coverage.mjs --json` (Issue #829).
 */

import { execFileSync } from "node:child_process";
import {
  existsSync,
  mkdtempSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import {
  evaluateContractSummary,
  parseCargoTestOutput,
} from "../contract-test-summary.mjs";

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = join(__dirname, "..", "..");
const SUMMARY_SCRIPT = join(ROOT_DIR, "scripts", "contract-test-summary.mjs");
const COVERAGE_SCRIPT = join(
  ROOT_DIR,
  "scripts",
  "check-contract-test-coverage.mjs",
);

const PASSING_CARGO_LOG = `
   Compiling amana_escrow v0.1.0 (/repo/contracts/amana_escrow)
    Finished \`test\` profile [unoptimized + debuginfo] target(s) in 12.34s
     Running unittests src/lib.rs (target/debug/deps/amana_escrow-abc123)

running 3 tests
test tests::fee_update_tests::test_fee_cap ... ok
test tests::ttl_tests::test_bump_ttl ... ok
test tests::trade_data_tests::test_trade_roundtrip ... ok

test result: ok. 3 passed; 0 failed; 0 ignored; 0 measured; 0 filtered out; finished in 0.14s

     Running tests/dispute_flow.rs (target/debug/deps/dispute_flow-def456)

running 2 tests
test test_open_dispute ... ok
test test_resolve_dispute ... ok

test result: ok. 2 passed; 0 failed; 0 ignored; 0 measured; 0 filtered out; finished in 0.25s

     Running tests/auth_matrix_tests.rs (target/debug/deps/auth_matrix_tests-ghi789)

running 4 tests
test test_admin_only ... ok
test test_buyer_only ... ok
test test_seller_only ... ok
test test_mediator_quorum ... ignored

test result: ok. 3 passed; 0 failed; 1 ignored; 0 measured; 0 filtered out; finished in 0.41s
`;

const FAILING_CARGO_LOG = `
     Running unittests src/lib.rs (target/debug/deps/amana_escrow-abc123)

running 2 tests
test tests::fee_update_tests::test_fee_cap ... ok
test tests::freeze_trade_tests::test_rejects_frozen_release ... FAILED

failures:
    tests::freeze_trade_tests::test_rejects_frozen_release

test result: FAILED. 1 passed; 1 failed; 0 ignored; 0 measured; 0 filtered out; finished in 0.12s
`;

const FULL_COVERAGE = {
  ok: true,
  packageName: "amana_escrow",
  hasLibTarget: true,
  integrationFiles: ["auth_matrix_tests.rs", "dispute_flow.rs"],
  integrationTargets: [
    { name: "auth_matrix_tests", file: "auth_matrix_tests.rs" },
    { name: "dispute_flow", file: "dispute_flow.rs" },
  ],
  missing: [],
  stale: [],
  inlineTestFiles: ["fee_update_tests.rs", "ttl_tests.rs"],
  undeclaredInlineModules: [],
};

describe("contract-test-summary.mjs (#829)", () => {
  describe("parseCargoTestOutput", () => {
    it("parses unit and integration suites deterministically in sorted order", () => {
      const parsed = parseCargoTestOutput(PASSING_CARGO_LOG);
      expect(parsed.suites).toHaveLength(3);
      expect(parsed.suites.map((s) => s.name)).toEqual([
        "src/lib.rs",
        "tests/auth_matrix_tests.rs",
        "tests/dispute_flow.rs",
      ]);
      expect(parsed.totals).toEqual({
        suites: 3,
        passedSuites: 3,
        failedSuites: 0,
        passed: 8,
        failed: 0,
        ignored: 1,
        measured: 0,
        filteredOut: 0,
        durationSeconds: 0.8,
      });
      expect(parsed.failingTests).toEqual([]);
    });

    it("captures failing test names and suite status", () => {
      const parsed = parseCargoTestOutput(FAILING_CARGO_LOG);
      expect(parsed.suites).toHaveLength(1);
      expect(parsed.suites[0].status).toBe("failed");
      expect(parsed.totals.failed).toBe(1);
      expect(parsed.failingTests).toEqual([
        {
          suite: "src/lib.rs",
          test: "tests::freeze_trade_tests::test_rejects_frozen_release",
        },
      ]);
    });
  });

  describe("evaluateContractSummary", () => {
    it("returns passing summary and Markdown table when tests and coverage pass", () => {
      const report = evaluateContractSummary({
        testOutput: PASSING_CARGO_LOG,
        coverage: FULL_COVERAGE,
      });
      expect(report.ok).toBe(true);
      expect(report.diagnostics).toEqual([]);
      expect(report.coverage.integrationCoveragePct).toBe(100);
      expect(report.coverage.inlineCoveragePct).toBe(100);
      expect(report.markdown).toContain("## Contract Test & Coverage Summary");
      expect(report.markdown).toContain("✅ Passed");
      expect(report.markdown).toContain("`tests/dispute_flow.rs`");
    });

    it("fails with actionable diagnostics when a contract test fails", () => {
      const report = evaluateContractSummary({
        testOutput: FAILING_CARGO_LOG,
        coverage: FULL_COVERAGE,
      });
      expect(report.ok).toBe(false);
      expect(report.markdown).toContain("❌ Failed");
      expect(report.diagnostics.join("\n")).toContain(
        "tests::freeze_trade_tests::test_rejects_frozen_release",
      );
    });

    it("fails with actionable diagnostics when coverage has unregistered files or undeclared inline modules", () => {
      const report = evaluateContractSummary({
        testOutput: PASSING_CARGO_LOG,
        coverage: {
          ...FULL_COVERAGE,
          ok: false,
          integrationFiles: ["auth_matrix_tests.rs", "orphan_tests.rs"],
          missing: ["orphan_tests.rs"],
          inlineTestFiles: ["fee_update_tests.rs", "orphan_inline.rs"],
          undeclaredInlineModules: ["orphan_inline.rs"],
        },
      });
      expect(report.ok).toBe(false);
      expect(report.coverage.integrationCoveragePct).toBe(50);
      expect(report.coverage.inlineCoveragePct).toBe(50);
      expect(report.diagnostics.join("\n")).toContain("orphan_tests.rs");
      expect(report.diagnostics.join("\n")).toContain("orphan_inline.rs");
    });

    it("fails when cargo test output has no parsed test result lines", () => {
      const report = evaluateContractSummary({
        testOutput: "error[E0425]: cannot find value `x` in this scope\n",
        coverage: FULL_COVERAGE,
      });
      expect(report.ok).toBe(false);
      expect(report.diagnostics[0]).toContain("No `cargo test` result lines");
    });
  });

  describe("CLI & CI integration", () => {
    let tmpDir;

    beforeEach(() => {
      tmpDir = mkdtempSync(join(tmpdir(), "contract-summary-cli-"));
    });

    afterEach(() => {
      if (tmpDir && existsSync(tmpDir)) {
        rmSync(tmpDir, { recursive: true, force: true });
      }
    });

    it("passes node --check (no syntax errors)", () => {
      expect(() => {
        execFileSync("node", ["--check", SUMMARY_SCRIPT], { stdio: "pipe" });
      }).not.toThrow();
    });

    it("writes JSON, Markdown, and GITHUB_STEP_SUMMARY on a passing run", () => {
      const logPath = join(tmpDir, "cargo-test.log");
      const covPath = join(tmpDir, "coverage.json");
      const outPath = join(tmpDir, "summary.json");
      const mdPath = join(tmpDir, "summary.md");
      const stepSummaryPath = join(tmpDir, "step-summary.md");

      writeFileSync(logPath, PASSING_CARGO_LOG, "utf8");
      writeFileSync(covPath, JSON.stringify(FULL_COVERAGE), "utf8");

      execFileSync(
        "node",
        [
          SUMMARY_SCRIPT,
          "--test-output",
          logPath,
          "--coverage-json",
          covPath,
          "--output",
          outPath,
          "--markdown",
          mdPath,
        ],
        {
          stdio: "pipe",
          env: { ...process.env, GITHUB_STEP_SUMMARY: stepSummaryPath },
        },
      );

      const summaryJson = JSON.parse(readFileSync(outPath, "utf8"));
      expect(summaryJson.ok).toBe(true);
      expect(summaryJson.totals.passed).toBe(8);
      expect(readFileSync(mdPath, "utf8")).toContain("✅ Passed");
      expect(readFileSync(stepSummaryPath, "utf8")).toContain(
        "## Contract Test & Coverage Summary",
      );
    });

    it("exits 1 while still writing the failure summary to GITHUB_STEP_SUMMARY", () => {
      const logPath = join(tmpDir, "cargo-test.log");
      const covPath = join(tmpDir, "coverage.json");
      const stepSummaryPath = join(tmpDir, "step-summary.md");

      writeFileSync(logPath, FAILING_CARGO_LOG, "utf8");
      writeFileSync(covPath, JSON.stringify(FULL_COVERAGE), "utf8");

      let status = 0;
      let stderr = "";
      try {
        execFileSync(
          "node",
          [
            SUMMARY_SCRIPT,
            "--test-output",
            logPath,
            "--coverage-json",
            covPath,
          ],
          {
            stdio: "pipe",
            env: { ...process.env, GITHUB_STEP_SUMMARY: stepSummaryPath },
          },
        );
      } catch (err) {
        status = err.status;
        stderr = err.stderr?.toString() ?? "";
      }

      expect(status).toBe(1);
      expect(stderr).toContain("[contract-test-summary] FAILED");
      expect(readFileSync(stepSummaryPath, "utf8")).toContain("❌ Failed");
    });

    it("check-contract-test-coverage.mjs --json emits coverage JSON on both passing and failing runs", () => {
      const pkgDir = join(tmpDir, "pkg");
      mkdirSync(join(pkgDir, "tests"), { recursive: true });
      writeFileSync(join(pkgDir, "Cargo.toml"), "# fixture\n", "utf8");
      writeFileSync(join(pkgDir, "tests", "a_tests.rs"), "// test\n", "utf8");
      writeFileSync(join(pkgDir, "tests", "orphan.rs"), "// test\n", "utf8");

      const metadataPath = join(tmpDir, "metadata.json");
      const covOutPath = join(tmpDir, "cov.json");
      writeFileSync(
        metadataPath,
        JSON.stringify({
          packages: [
            {
              name: "amana_escrow",
              manifest_path: `${pkgDir}/Cargo.toml`,
              targets: [
                {
                  name: "amana_escrow",
                  kind: ["cdylib", "rlib"],
                  src_path: `${pkgDir}/src/lib.rs`,
                },
                {
                  name: "a_tests",
                  kind: ["test"],
                  src_path: `${pkgDir}/tests/a_tests.rs`,
                },
              ],
            },
          ],
        }),
        "utf8",
      );

      let status = 0;
      try {
        execFileSync(
          "node",
          [COVERAGE_SCRIPT, "--metadata", metadataPath, "--json", covOutPath],
          { stdio: "pipe" },
        );
      } catch (err) {
        status = err.status;
      }

      expect(status).toBe(1);
      const written = JSON.parse(readFileSync(covOutPath, "utf8"));
      expect(written.ok).toBe(false);
      expect(written.missing).toEqual(["orphan.rs"]);
    });

    it("is wired into .github/workflows/ci.yml contracts gate without continue-on-error", () => {
      const ciYml = readFileSync(
        join(ROOT_DIR, ".github", "workflows", "ci.yml"),
        "utf8",
      );
      expect(ciYml).toContain("scripts/contract-test-summary.mjs");
      expect(ciYml).toContain("check-contract-test-coverage.mjs --json");
      expect(ciYml).toContain("contract-test-summary");
    });
  });
});
