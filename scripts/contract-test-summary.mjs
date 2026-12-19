#!/usr/bin/env node
/**
 * contract-test-summary.mjs
 *
 * Parses `cargo test` output and contract test-coverage results from
 * `scripts/check-contract-test-coverage.mjs --json` to render a deterministic
 * Markdown pull-request / GitHub Actions step summary and JSON report.
 *
 * Usage:
 *   node scripts/contract-test-summary.mjs \
 *     --test-output reports/contracts/cargo-test.log \
 *     --coverage-json reports/contracts/coverage.json \
 *     --output reports/contracts/summary.json \
 *     --markdown reports/contracts/summary.md
 *
 * Exit codes:
 *   0 — all contract tests passed and coverage checks are clean
 *   1 — test failure, coverage gap, or missing/empty test results
 *   2 — invalid arguments or unreadable input file
 */

import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { dirname, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const KIND_ORDER = { unit: 0, integration: 1, doctest: 2, unknown: 3 };

/**
 * Classifies a `cargo test` suite header line (`Running ...` or `Doc-tests ...`).
 *
 * @param {string} line
 * @returns {{ name: string, kind: "unit" | "integration" | "doctest" } | null}
 */
export function parseSuiteHeader(line) {
  const trimmed = line.trim();

  const unitMatch = trimmed.match(/^Running unittests\s+([^\s(]+)/);
  if (unitMatch) {
    return { name: unitMatch[1], kind: "unit" };
  }

  const integrationMatch = trimmed.match(/^Running\s+(tests\/[^\s(]+)/);
  if (integrationMatch) {
    return { name: integrationMatch[1], kind: "integration" };
  }

  const genericRunning = trimmed.match(/^Running\s+([^\s(]+)/);
  if (genericRunning) {
    const target = genericRunning[1];
    return {
      name: target,
      kind: target.startsWith("tests/") ? "integration" : "unit",
    };
  }

  const docMatch = trimmed.match(/^Doc-tests\s+(\S+)/);
  if (docMatch) {
    return { name: `doc-tests:${docMatch[1]}`, kind: "doctest" };
  }

  return null;
}

/**
 * Parses `cargo test` stdout/stderr into deterministic per-suite and aggregate
 * test execution statistics.
 *
 * @param {string} rawOutput
 */
export function parseCargoTestOutput(rawOutput) {
  const lines = String(rawOutput ?? "").split(/\r?\n/);
  const suites = [];
  let currentSuite = null;
  let currentFailures = [];

  const resultRegex =
    /^test result:\s+(ok|FAILED)\.\s+(\d+)\s+passed;\s+(\d+)\s+failed;\s+(\d+)\s+ignored;\s+(\d+)\s+measured;\s+(\d+)\s+filtered out(?:;\s+finished in\s+([0-9.]+)s)?/;

  for (const line of lines) {
    const header = parseSuiteHeader(line);
    if (header) {
      currentSuite = header;
      currentFailures = [];
      continue;
    }

    const failedTestMatch = line.match(/^test\s+(.+?)\s+\.\.\.\s+FAILED$/);
    if (failedTestMatch) {
      currentFailures.push(failedTestMatch[1].trim());
      continue;
    }

    const resMatch = line.trim().match(resultRegex);
    if (resMatch) {
      const status = resMatch[1] === "ok" ? "passed" : "failed";
      const passed = Number.parseInt(resMatch[2], 10);
      const failed = Number.parseInt(resMatch[3], 10);
      const ignored = Number.parseInt(resMatch[4], 10);
      const measured = Number.parseInt(resMatch[5], 10);
      const filteredOut = Number.parseInt(resMatch[6], 10);
      const durationSeconds =
        resMatch[7] !== undefined ? Number.parseFloat(resMatch[7]) : null;

      suites.push({
        name: currentSuite?.name ?? `suite-${suites.length + 1}`,
        kind: currentSuite?.kind ?? "unknown",
        status,
        passed,
        failed,
        ignored,
        measured,
        filteredOut,
        durationSeconds,
        failingTests: [...currentFailures].sort(),
      });

      currentSuite = null;
      currentFailures = [];
    }
  }

  suites.sort((a, b) => {
    const kindDiff =
      (KIND_ORDER[a.kind] ?? KIND_ORDER.unknown) -
      (KIND_ORDER[b.kind] ?? KIND_ORDER.unknown);
    if (kindDiff !== 0) return kindDiff;
    return a.name.localeCompare(b.name);
  });

  const totals = {
    suites: suites.length,
    passedSuites: suites.filter((s) => s.status === "passed").length,
    failedSuites: suites.filter((s) => s.status === "failed").length,
    passed: suites.reduce((sum, s) => sum + s.passed, 0),
    failed: suites.reduce((sum, s) => sum + s.failed, 0),
    ignored: suites.reduce((sum, s) => sum + s.ignored, 0),
    measured: suites.reduce((sum, s) => sum + s.measured, 0),
    filteredOut: suites.reduce((sum, s) => sum + s.filteredOut, 0),
    durationSeconds: Number(
      suites
        .reduce((sum, s) => sum + (s.durationSeconds ?? 0), 0)
        .toFixed(2),
    ),
  };

  const failingTests = suites.flatMap((suite) =>
    suite.failingTests.map((testName) => ({
      suite: suite.name,
      test: testName,
    })),
  );

  return { suites, totals, failingTests };
}

/**
 * Evaluates parsed `cargo test` results alongside contract coverage metadata
 * and produces a deterministic report with actionable diagnostics.
 *
 * @param {object} input
 * @param {string|null} [input.testOutput]
 * @param {object|null} [input.coverage]
 * @param {boolean} [input.requireTests=true]
 * @param {boolean} [input.requireCoverage=true]
 */
export function evaluateContractSummary({
  testOutput = null,
  coverage = null,
  requireTests = true,
  requireCoverage = true,
} = {}) {
  const diagnostics = [];
  const parsed = parseCargoTestOutput(testOutput ?? "");

  if (requireTests && parsed.suites.length === 0) {
    diagnostics.push(
      "No `cargo test` result lines were parsed from the test log. Check whether contract compilation or `cargo test --locked` aborted before running tests.",
    );
  }

  if (parsed.totals.failed > 0 || parsed.totals.failedSuites > 0) {
    const failedSuiteNames = parsed.suites
      .filter((s) => s.status === "failed")
      .map((s) => `${s.name} (${s.failed} failed)`);
    diagnostics.push(
      `Contract test execution failed: ${parsed.totals.failed} failing test(s) across ${failedSuiteNames.join(", ")}.`,
    );
    for (const item of parsed.failingTests) {
      diagnostics.push(`Failing test: ${item.suite} :: ${item.test}`);
    }
  }

  let normalizedCoverage = null;
  if (coverage) {
    const integrationFiles = [...(coverage.integrationFiles ?? [])].sort();
    const integrationTargets = [...(coverage.integrationTargets ?? [])].sort(
      (a, b) => String(a.name).localeCompare(String(b.name)),
    );
    const missing = [...(coverage.missing ?? [])].sort();
    const stale = [...(coverage.stale ?? [])].sort();
    const inlineTestFiles = [...(coverage.inlineTestFiles ?? [])].sort();
    const undeclaredInlineModules = [
      ...(coverage.undeclaredInlineModules ?? []),
    ].sort();
    const hasLibTarget = Boolean(coverage.hasLibTarget);

    const coveredIntegrationCount = integrationFiles.length - missing.length;
    const declaredInlineCount =
      inlineTestFiles.length - undeclaredInlineModules.length;

    const integrationCoveragePct =
      integrationFiles.length > 0
        ? Number(
            ((coveredIntegrationCount / integrationFiles.length) * 100).toFixed(
              1,
            ),
          )
        : 100;
    const inlineCoveragePct =
      inlineTestFiles.length > 0
        ? Number(
            ((declaredInlineCount / inlineTestFiles.length) * 100).toFixed(1),
          )
        : 100;

    const coverageOk =
      hasLibTarget &&
      missing.length === 0 &&
      stale.length === 0 &&
      undeclaredInlineModules.length === 0;

    normalizedCoverage = {
      ok: coverageOk,
      packageName: coverage.packageName ?? "amana_escrow",
      hasLibTarget,
      integrationTotal: integrationFiles.length,
      integrationCovered: coveredIntegrationCount,
      integrationCoveragePct,
      integrationTargetCount: integrationTargets.length,
      inlineTotal: inlineTestFiles.length,
      inlineDeclared: declaredInlineCount,
      inlineCoveragePct,
      missing,
      stale,
      undeclaredInlineModules,
    };

    if (!hasLibTarget) {
      diagnostics.push(
        "Coverage gap: library target is missing from cargo metadata; inline #[cfg(test)] modules will not run.",
      );
    }
    if (missing.length > 0) {
      diagnostics.push(
        `Coverage gap: unregistered integration test file(s): ${missing.join(", ")}. Ensure each file under contracts/amana_escrow/tests/ is a Cargo test target.`,
      );
    }
    if (stale.length > 0) {
      diagnostics.push(
        `Coverage gap: stale cargo test target(s) pointing to missing files: ${stale.join(", ")}.`,
      );
    }
    if (undeclaredInlineModules.length > 0) {
      diagnostics.push(
        `Coverage gap: undeclared inline test module(s): ${undeclaredInlineModules.join(", ")}. Add \`pub mod <name>;\` to contracts/amana_escrow/src/tests/mod.rs.`,
      );
    }
  } else if (requireCoverage) {
    diagnostics.push(
      "Contract test coverage JSON is missing. Run `node scripts/check-contract-test-coverage.mjs --json <path>` before generating the summary.",
    );
  }

  const ok = diagnostics.length === 0;
  const report = {
    schemaVersion: 1,
    ok,
    status: ok ? "passed" : "failed",
    totals: parsed.totals,
    suites: parsed.suites,
    failingTests: parsed.failingTests,
    coverage: normalizedCoverage,
    diagnostics,
  };

  return {
    ...report,
    markdown: renderContractSummaryMarkdown(report),
  };
}

/**
 * Renders a GitHub Pull Request / Actions step summary Markdown table.
 */
export function renderContractSummaryMarkdown(report) {
  const statusBadge = report.ok ? "✅ Passed" : "❌ Failed";
  const lines = [
    "## Contract Test & Coverage Summary",
    "",
    `**Overall Status:** ${statusBadge}`,
    "",
    "### Test Execution Totals",
    "",
    "| Suites | Passed Suites | Failed Suites | Passed Tests | Failed Tests | Ignored | Filtered | Total Duration (s) |",
    "|---:|---:|---:|---:|---:|---:|---:|---:|",
    `| ${report.totals.suites} | ${report.totals.passedSuites} | ${report.totals.failedSuites} | ${report.totals.passed} | ${report.totals.failed} | ${report.totals.ignored} | ${report.totals.filteredOut} | ${report.totals.durationSeconds.toFixed(2)} |`,
  ];

  lines.push("", "### Contract Test Target Coverage", "");
  if (report.coverage) {
    const c = report.coverage;
    lines.push(
      "| Metric | Covered | Total | Coverage | Status |",
      "|---|---:|---:|---:|---|",
      `| Integration test suites (\`tests/*.rs\`) | ${c.integrationCovered} | ${c.integrationTotal} | ${c.integrationCoveragePct.toFixed(1)}% | ${c.missing.length === 0 && c.stale.length === 0 ? "✅ Complete" : "❌ Gap"} |`,
      `| Inline test modules (\`src/tests/*.rs\`) | ${c.inlineDeclared} | ${c.inlineTotal} | ${c.inlineCoveragePct.toFixed(1)}% | ${c.undeclaredInlineModules.length === 0 ? "✅ Complete" : "❌ Gap"} |`,
      `| Library target (\`#[cfg(test)]\`) | ${c.hasLibTarget ? 1 : 0} | 1 | ${c.hasLibTarget ? "100.0%" : "0.0%"} | ${c.hasLibTarget ? "✅ Present" : "❌ Missing"} |`,
    );
  } else {
    lines.push("_Coverage metadata unavailable for this run._");
  }

  if (report.suites.length > 0) {
    lines.push(
      "",
      "### Per-Suite Breakdown",
      "",
      "| Suite | Kind | Status | Passed | Failed | Ignored | Duration (s) |",
      "|---|---|---|---:|---:|---:|---:|",
    );
    for (const suite of report.suites) {
      const duration =
        suite.durationSeconds === null
          ? "n/a"
          : suite.durationSeconds.toFixed(2);
      lines.push(
        `| \`${suite.name}\` | ${suite.kind} | ${suite.status === "passed" ? "✅ ok" : "❌ FAILED"} | ${suite.passed} | ${suite.failed} | ${suite.ignored} | ${duration} |`,
      );
    }
  }

  if (report.diagnostics.length > 0) {
    lines.push("", "### Actionable Diagnostics", "");
    for (const diag of report.diagnostics) {
      lines.push(`- ${diag}`);
    }
  }

  return lines.join("\n");
}

export function parseArgs(argv) {
  const args = {
    testOutputPath: null,
    coverageJsonPath: null,
    outputPath: null,
    markdownPath: null,
    requireTests: true,
    requireCoverage: true,
    writeStepSummary: true,
  };

  for (let i = 2; i < argv.length; i++) {
    const token = argv[i];
    if (token === "--test-output") {
      args.testOutputPath = resolve(argv[++i]);
    } else if (token === "--coverage-json") {
      args.coverageJsonPath = resolve(argv[++i]);
    } else if (token === "--output") {
      args.outputPath = resolve(argv[++i]);
    } else if (token === "--markdown") {
      args.markdownPath = resolve(argv[++i]);
    } else if (token === "--allow-missing-tests") {
      args.requireTests = false;
    } else if (token === "--allow-missing-coverage") {
      args.requireCoverage = false;
    } else if (token === "--no-step-summary") {
      args.writeStepSummary = false;
    } else {
      throw new Error(`Unknown argument: ${token}`);
    }
  }

  if (!args.testOutputPath && !args.coverageJsonPath) {
    throw new Error(
      "At least one of --test-output or --coverage-json must be provided",
    );
  }

  return args;
}

export function main(argv = process.argv) {
  let args;
  try {
    args = parseArgs(argv);
  } catch (err) {
    console.error(`[contract-test-summary] ERROR: ${err.message}`);
    process.exit(2);
  }

  let testOutput = null;
  if (args.testOutputPath && existsSync(args.testOutputPath)) {
    testOutput = readFileSync(args.testOutputPath, "utf8");
  }

  let coverage = null;
  if (args.coverageJsonPath && existsSync(args.coverageJsonPath)) {
    try {
      coverage = JSON.parse(readFileSync(args.coverageJsonPath, "utf8"));
    } catch (err) {
      console.error(
        `[contract-test-summary] ERROR: failed to parse coverage JSON at ${args.coverageJsonPath}: ${err.message}`,
      );
      process.exit(2);
    }
  }

  const report = evaluateContractSummary({
    testOutput,
    coverage,
    requireTests: args.requireTests,
    requireCoverage: args.requireCoverage,
  });

  if (args.outputPath) {
    mkdirSync(dirname(args.outputPath), { recursive: true });
    const { markdown: _md, ...jsonReport } = report;
    writeFileSync(
      args.outputPath,
      JSON.stringify(jsonReport, null, 2) + "\n",
      "utf8",
    );
  }

  if (args.markdownPath) {
    mkdirSync(dirname(args.markdownPath), { recursive: true });
    writeFileSync(args.markdownPath, report.markdown + "\n", "utf8");
  }

  if (args.writeStepSummary && process.env.GITHUB_STEP_SUMMARY) {
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, report.markdown + "\n");
  }

  console.log(report.markdown);

  if (!report.ok) {
    console.error(
      `[contract-test-summary] FAILED — ${report.diagnostics.length} diagnostic(s) found:`,
    );
    for (const diag of report.diagnostics) {
      console.error(`  - ${diag}`);
    }
    process.exit(1);
  }

  process.exit(0);
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  main();
}
