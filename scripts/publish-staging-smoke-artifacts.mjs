#!/usr/bin/env node
/**
 * publish-staging-smoke-artifacts.mjs
 *
 * Parses staging validation (`scripts/staging-validate.sh`) and admin smoke
 * test (`scripts/staging-admin-smoke-test.sh`) logs, validates all required
 * staging smoke checks, sanitizes credentials, and writes deterministic
 * per-workflow-run artifacts:
 *
 *   - smoke-test-report.json   (canonical sorted JSON + deterministic SHA-256)
 *   - smoke-test-summary.md    (Markdown summary; also appended to GITHUB_STEP_SUMMARY)
 *   - manifest.json            (per-file byte sizes + SHA-256 digests)
 *
 * Zero volatile wall-clock timestamps are written into the artifacts; given
 * identical logs and workflow run metadata, every output file is byte-for-byte
 * identical across invocations.
 *
 * Usage:
 *   node scripts/publish-staging-smoke-artifacts.mjs \
 *     --validate-log reports/staging-smoke/raw/staging-validate.log \
 *     --admin-log reports/staging-smoke/raw/staging-admin-smoke.log \
 *     --output-dir reports/staging-smoke/artifacts \
 *     --run-id 12345 --run-attempt 1 --git-sha abcdef1234
 *
 *   node scripts/publish-staging-smoke-artifacts.mjs --verify reports/staging-smoke/artifacts
 *
 * Exit codes:
 *   0 — all required staging smoke checks passed and deterministic artifacts published (or verified)
 *   1 — smoke check failure, missing required checks, or artifact integrity mismatch
 *   2 — invalid CLI arguments
 */

import { createHash } from "node:crypto";
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

export const REQUIRED_VALIDATE_SECTIONS = [
  "Database connectivity",
  "Schema health",
  "Seed data",
  "Trade status coverage",
  "Dispute status coverage",
  "Referential integrity",
];

export const REQUIRED_ADMIN_SMOKE_STEPS = [
  { id: "1/4", name: "Health endpoint (/health)" },
  { id: "2/4", name: "Unauthenticated admin audit (/api/admin/audit -> 401)" },
  {
    id: "3/4",
    name: "Non-admin token rejection (/api/admin/audit -> 401/403)",
  },
  { id: "4/4", name: "Readiness path (/health/ready)" },
];

/**
 * Computes lowercase hex SHA-256 of UTF-8 string or Buffer content.
 */
export function sha256(content) {
  return createHash("sha256").update(content).digest("hex");
}

/**
 * Recursively sorts object keys for byte-deterministic JSON serialization.
 */
export function canonicalize(value) {
  if (Array.isArray(value)) {
    return value.map((item) => canonicalize(item));
  }
  if (value !== null && typeof value === "object") {
    const out = {};
    for (const key of Object.keys(value).sort()) {
      out[key] = canonicalize(value[key]);
    }
    return out;
  }
  return value;
}

export function canonicalJson(value) {
  return JSON.stringify(canonicalize(value), null, 2) + "\n";
}

/**
 * Redacts connection-string passwords, bearer tokens, and secret key
 * assignments so published artifacts never expose credentials.
 */
export function sanitizeLogText(rawText) {
  return String(rawText ?? "")
    .replace(/([a-zA-Z][a-zA-Z0-9+.-]*:\/\/[^:/@\s]+):([^@\s]+)@/g, "$1:***@")
    .replace(/(Bearer\s+)[A-Za-z0-9._~+/=-]+/gi, "$1***")
    .replace(
      /\b(ADMIN_SECRET_KEY|JWT_SECRET|STAGING_POSTGRES_PASSWORD|STAGING_REDIS_PASSWORD|DATABASE_URL)=([^\s]+)/g,
      "$1=***",
    );
}

/**
 * Parses `scripts/staging-validate.sh` output into structured sections and
 * check outcomes.
 */
export function parseStagingValidateLog(rawLog) {
  const sanitized = sanitizeLogText(rawLog);
  const lines = sanitized.split(/\r?\n/);

  let currentSection = null;
  let inNestedAdminSmoke = false;
  const sections = new Set();
  const checks = [];
  let reportedPass = null;
  let reportedFail = null;

  for (const line of lines) {
    const sectionMatch = line.match(/^\[(\d+)\]\s+(.+)$/);
    if (sectionMatch) {
      currentSection = sectionMatch[2].trim();
      sections.add(currentSection);
      inNestedAdminSmoke = currentSection.toLowerCase().includes("admin route");
      continue;
    }

    // Ignore nested admin smoke output lines inside section [7] except the
    // outer pass/fail verdict line emitted by staging-validate.sh itself.
    if (inNestedAdminSmoke && /^\[(\d+)\/(\d+)\]/.test(line.trim())) {
      continue;
    }

    const passMatch = line.match(/^\s*✓\s+(.+)$/);
    if (passMatch) {
      const label = passMatch[1].trim();
      if (
        inNestedAdminSmoke &&
        label !== "Admin route smoke test passed"
      ) {
        continue;
      }
      checks.push({
        section: currentSection ?? "General",
        label,
        status: "passed",
      });
      continue;
    }

    const failMatch = line.match(/^\s*✗\s+(.+)$/);
    if (failMatch) {
      const label = failMatch[1].trim();
      if (
        inNestedAdminSmoke &&
        label !== "Admin route smoke test failed"
      ) {
        continue;
      }
      checks.push({
        section: currentSection ?? "General",
        label,
        status: "failed",
      });
      continue;
    }

    const summaryMatch = line.match(
      /Results:\s+(\d+)\s+passed,\s+(\d+)\s+failed/,
    );
    if (summaryMatch && !line.includes("Admin Smoke Test")) {
      reportedPass = Number.parseInt(summaryMatch[1], 10);
      reportedFail = Number.parseInt(summaryMatch[2], 10);
    }
  }

  checks.sort((a, b) => {
    const sec = a.section.localeCompare(b.section);
    return sec !== 0 ? sec : a.label.localeCompare(b.label);
  });

  const passed = checks.filter((c) => c.status === "passed").length;
  const failed = checks.filter((c) => c.status === "failed").length;

  return {
    sections: [...sections].sort(),
    checks,
    counts: {
      total: checks.length,
      passed,
      failed,
      reportedPass,
      reportedFail,
    },
  };
}

/**
 * Parses `scripts/staging-admin-smoke-test.sh` output into structured step
 * checks.
 */
export function parseStagingAdminSmokeLog(rawLog) {
  const sanitized = sanitizeLogText(rawLog);
  const lines = sanitized.split(/\r?\n/);

  let currentStep = null;
  let currentStepDesc = null;
  const checks = [];
  let reportedPass = null;
  let reportedFail = null;

  for (const line of lines) {
    const stepMatch = line.match(/^\[(\d+\/\d+)\]\s+(.+)$/);
    if (stepMatch) {
      currentStep = stepMatch[1].trim();
      currentStepDesc = stepMatch[2].trim();
      continue;
    }

    const passMatch = line.match(/^\s*✓\s+(.+)$/);
    if (passMatch && currentStep) {
      checks.push({
        step: currentStep,
        description: currentStepDesc,
        label: passMatch[1].trim(),
        status: "passed",
      });
      continue;
    }

    const failMatch = line.match(/^\s*✗\s+(.+)$/);
    if (failMatch && currentStep) {
      checks.push({
        step: currentStep,
        description: currentStepDesc,
        label: failMatch[1].trim(),
        status: "failed",
      });
      continue;
    }

    const summaryMatch = line.match(
      /Staging Admin Smoke Test Results:\s+(\d+)\s+passed,\s+(\d+)\s+failed/,
    );
    if (summaryMatch) {
      reportedPass = Number.parseInt(summaryMatch[1], 10);
      reportedFail = Number.parseInt(summaryMatch[2], 10);
    }
  }

  checks.sort((a, b) => a.step.localeCompare(b.step));

  const passed = checks.filter((c) => c.status === "passed").length;
  const failed = checks.filter((c) => c.status === "failed").length;

  return {
    checks,
    counts: {
      total: checks.length,
      passed,
      failed,
      reportedPass,
      reportedFail,
    },
  };
}

/**
 * Evaluates staging validation + admin smoke logs and produces deterministic
 * report JSON, Markdown summary, and manifest content.
 */
export function buildStagingSmokeArtifacts({
  validateLog = null,
  adminLog = null,
  runMeta = {},
} = {}) {
  const run = {
    environment: String(runMeta.environment ?? "staging"),
    gitSha: String(runMeta.gitSha ?? "unknown"),
    runAttempt: String(runMeta.runAttempt ?? "1"),
    runId: String(runMeta.runId ?? "local"),
    workflow: String(runMeta.workflow ?? "Staging Deploy"),
  };

  const diagnostics = [];
  const stagingValidate = parseStagingValidateLog(validateLog ?? "");
  const adminSmoke = parseStagingAdminSmokeLog(adminLog ?? "");

  if (!validateLog || stagingValidate.checks.length === 0) {
    diagnostics.push(
      "Missing or empty staging validation log (`scripts/staging-validate.sh`). Ensure staging validation ran and its output was captured.",
    );
  } else {
    const foundSections = new Set(stagingValidate.sections);
    for (const reqSection of REQUIRED_VALIDATE_SECTIONS) {
      if (!foundSections.has(reqSection)) {
        diagnostics.push(
          `Staging validation is missing required section: "${reqSection}".`,
        );
      }
    }
    for (const check of stagingValidate.checks) {
      if (check.status === "failed") {
        diagnostics.push(
          `Staging validation check failed [${check.section}]: ${check.label}`,
        );
      }
    }
  }

  if (!adminLog || adminSmoke.checks.length === 0) {
    diagnostics.push(
      "Missing or empty staging admin smoke-test log (`scripts/staging-admin-smoke-test.sh`). Ensure admin smoke tests ran and their output was captured.",
    );
  } else {
    const foundSteps = new Set(adminSmoke.checks.map((c) => c.step));
    for (const reqStep of REQUIRED_ADMIN_SMOKE_STEPS) {
      if (!foundSteps.has(reqStep.id)) {
        diagnostics.push(
          `Admin smoke test is missing required check [${reqStep.id}] ${reqStep.name}.`,
        );
      }
    }
    for (const check of adminSmoke.checks) {
      if (check.status === "failed") {
        diagnostics.push(
          `Admin smoke check failed [${check.step}]: ${check.label}`,
        );
      }
    }
  }

  const totalChecks =
    stagingValidate.counts.total + adminSmoke.counts.total;
  const passedChecks =
    stagingValidate.counts.passed + adminSmoke.counts.passed;
  const failedChecks =
    stagingValidate.counts.failed + adminSmoke.counts.failed;
  const ok = diagnostics.length === 0;

  const reportBody = {
    diagnostics,
    ok,
    run,
    schemaVersion: 1,
    status: ok ? "passed" : "failed",
    suites: {
      adminSmoke,
      stagingValidate,
    },
    summary: {
      failedChecks,
      passedChecks,
      totalChecks,
    },
  };

  const reportSha256 = sha256(canonicalJson(reportBody));
  const report = {
    ...reportBody,
    reportSha256,
  };

  const reportJson = canonicalJson(report);
  const summaryMarkdown = renderStagingSmokeMarkdown(report) + "\n";

  const files = [
    {
      bytes: Buffer.byteLength(reportJson, "utf8"),
      name: "smoke-test-report.json",
      sha256: sha256(reportJson),
    },
    {
      bytes: Buffer.byteLength(summaryMarkdown, "utf8"),
      name: "smoke-test-summary.md",
      sha256: sha256(summaryMarkdown),
    },
  ].sort((a, b) => a.name.localeCompare(b.name));

  const artifactName = `staging-smoke-artifacts-run-${run.runId}-attempt-${run.runAttempt}`;
  const manifest = {
    artifactName,
    files,
    reportSha256,
    run,
    schemaVersion: 1,
    status: report.status,
  };
  const manifestJson = canonicalJson(manifest);

  return {
    ok,
    artifactName,
    report,
    manifest,
    files: {
      "smoke-test-report.json": reportJson,
      "smoke-test-summary.md": summaryMarkdown,
      "manifest.json": manifestJson,
    },
  };
}

/**
 * Renders deterministic Markdown summary of staging smoke-test artifacts.
 */
export function renderStagingSmokeMarkdown(report) {
  const badge = report.ok ? "✅ Passed" : "❌ Failed";
  const lines = [
    "## Staging Smoke-Test Artifacts Summary",
    "",
    `**Status:** ${badge} | **Run:** \`${report.run.runId}\` (attempt \`${report.run.runAttempt}\`) | **Commit:** \`${report.run.gitSha}\``,
    `**Deterministic Report SHA-256:** \`${report.reportSha256}\``,
    "",
    "| Suite | Passed | Failed | Total |",
    "|---|---:|---:|---:|",
    `| Staging Validation (\`staging-validate.sh\`) | ${report.suites.stagingValidate.counts.passed} | ${report.suites.stagingValidate.counts.failed} | ${report.suites.stagingValidate.counts.total} |`,
    `| Admin Route Smoke (\`staging-admin-smoke-test.sh\`) | ${report.suites.adminSmoke.counts.passed} | ${report.suites.adminSmoke.counts.failed} | ${report.suites.adminSmoke.counts.total} |`,
    `| **Total** | **${report.summary.passedChecks}** | **${report.summary.failedChecks}** | **${report.summary.totalChecks}** |`,
  ];

  if (report.suites.adminSmoke.checks.length > 0) {
    lines.push(
      "",
      "### Admin Smoke Checks",
      "",
      "| Step | Result | Outcome |",
      "|---|---|---|",
    );
    for (const check of report.suites.adminSmoke.checks) {
      lines.push(
        `| \`[${check.step}]\` | ${check.status === "passed" ? "✅ Pass" : "❌ Fail"} | ${check.label} |`,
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

/**
 * Writes the deterministic artifact bundle to `outputDir`.
 */
export function writeStagingSmokeArtifacts(outputDir, bundle) {
  mkdirSync(outputDir, { recursive: true });
  for (const filename of Object.keys(bundle.files).sort()) {
    writeFileSync(join(outputDir, filename), bundle.files[filename], "utf8");
  }
}

/**
 * Verifies an existing artifact directory's manifest, file sizes, SHA-256
 * digests, and canonical report hash.
 */
export function verifyStagingSmokeArtifacts(outputDir) {
  const diagnostics = [];
  const manifestPath = join(outputDir, "manifest.json");

  if (!existsSync(manifestPath)) {
    return {
      ok: false,
      diagnostics: [
        `Artifact manifest not found at ${manifestPath}. Re-run publish-staging-smoke-artifacts.mjs.`,
      ],
    };
  }

  let manifest;
  try {
    manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
  } catch (err) {
    return {
      ok: false,
      diagnostics: [`Invalid JSON in ${manifestPath}: ${err.message}`],
    };
  }

  if (!Array.isArray(manifest.files) || manifest.files.length === 0) {
    diagnostics.push("manifest.json must list at least one published file.");
  } else {
    for (const entry of manifest.files) {
      const filePath = join(outputDir, entry.name);
      if (!existsSync(filePath)) {
        diagnostics.push(
          `Manifest entry "${entry.name}" is missing on disk at ${filePath}.`,
        );
        continue;
      }
      const raw = readFileSync(filePath, "utf8");
      const actualBytes = Buffer.byteLength(raw, "utf8");
      const actualSha = sha256(raw);
      if (actualBytes !== entry.bytes) {
        diagnostics.push(
          `Byte-size mismatch for "${entry.name}": manifest=${entry.bytes}, actual=${actualBytes}.`,
        );
      }
      if (actualSha !== entry.sha256) {
        diagnostics.push(
          `SHA-256 digest mismatch for "${entry.name}": manifest=${entry.sha256}, actual=${actualSha}.`,
        );
      }
    }
  }

  const reportPath = join(outputDir, "smoke-test-report.json");
  if (existsSync(reportPath)) {
    try {
      const report = JSON.parse(readFileSync(reportPath, "utf8"));
      const { reportSha256, ...body } = report;
      const expectedSha = sha256(canonicalJson(body));
      if (reportSha256 !== expectedSha) {
        diagnostics.push(
          `reportSha256 mismatch in smoke-test-report.json: recorded=${reportSha256}, computed=${expectedSha}.`,
        );
      }
      if (manifest.reportSha256 !== reportSha256) {
        diagnostics.push(
          `manifest.json reportSha256 (${manifest.reportSha256}) does not match smoke-test-report.json (${reportSha256}).`,
        );
      }
    } catch (err) {
      diagnostics.push(`Invalid JSON in ${reportPath}: ${err.message}`);
    }
  }

  return {
    ok: diagnostics.length === 0,
    manifest,
    diagnostics,
  };
}

export function parseArgs(argv) {
  const args = {
    validateLogPath: null,
    adminLogPath: null,
    outputDir: null,
    verifyDir: null,
    runId: process.env.GITHUB_RUN_ID ?? "local",
    runAttempt: process.env.GITHUB_RUN_ATTEMPT ?? "1",
    gitSha: process.env.GITHUB_SHA ?? "unknown",
    workflow: process.env.GITHUB_WORKFLOW ?? "Staging Deploy",
    environment: "staging",
    writeStepSummary: true,
  };

  for (let i = 2; i < argv.length; i++) {
    const token = argv[i];
    if (token === "--validate-log") args.validateLogPath = resolve(argv[++i]);
    else if (token === "--admin-log") args.adminLogPath = resolve(argv[++i]);
    else if (token === "--output-dir") args.outputDir = resolve(argv[++i]);
    else if (token === "--verify") args.verifyDir = resolve(argv[++i]);
    else if (token === "--run-id") args.runId = argv[++i];
    else if (token === "--run-attempt") args.runAttempt = argv[++i];
    else if (token === "--git-sha") args.gitSha = argv[++i];
    else if (token === "--workflow") args.workflow = argv[++i];
    else if (token === "--environment") args.environment = argv[++i];
    else if (token === "--no-step-summary") args.writeStepSummary = false;
    else throw new Error(`Unknown argument: ${token}`);
  }

  if (!args.verifyDir && !args.outputDir) {
    throw new Error("Either --output-dir or --verify <dir> is required");
  }

  return args;
}

export function main(argv = process.argv) {
  let args;
  try {
    args = parseArgs(argv);
  } catch (err) {
    console.error(`[staging-smoke-artifacts] ERROR: ${err.message}`);
    process.exit(2);
  }

  if (args.verifyDir) {
    const verified = verifyStagingSmokeArtifacts(args.verifyDir);
    if (!verified.ok) {
      console.error(
        `[staging-smoke-artifacts] VERIFY FAILED — ${verified.diagnostics.length} issue(s):`,
      );
      for (const diag of verified.diagnostics) {
        console.error(`  - ${diag}`);
      }
      process.exit(1);
    }
    console.log(
      `[staging-smoke-artifacts] VERIFY OK — ${verified.manifest.files.length} artifact file(s) match SHA-256 manifest (${verified.manifest.reportSha256}).`,
    );
    process.exit(0);
  }

  const validateLog =
    args.validateLogPath && existsSync(args.validateLogPath)
      ? readFileSync(args.validateLogPath, "utf8")
      : null;
  const adminLog =
    args.adminLogPath && existsSync(args.adminLogPath)
      ? readFileSync(args.adminLogPath, "utf8")
      : null;

  const bundle = buildStagingSmokeArtifacts({
    validateLog,
    adminLog,
    runMeta: {
      environment: args.environment,
      gitSha: args.gitSha,
      runAttempt: args.runAttempt,
      runId: args.runId,
      workflow: args.workflow,
    },
  });

  writeStagingSmokeArtifacts(args.outputDir, bundle);

  if (args.writeStepSummary && process.env.GITHUB_STEP_SUMMARY) {
    appendFileSync(
      process.env.GITHUB_STEP_SUMMARY,
      bundle.files["smoke-test-summary.md"],
    );
  }

  if (!bundle.ok) {
    console.error(
      `[staging-smoke-artifacts] FAILED — published failure artifacts to ${args.outputDir} with ${bundle.report.diagnostics.length} diagnostic(s):`,
    );
    for (const diag of bundle.report.diagnostics) {
      console.error(`  - ${diag}`);
    }
    process.exit(1);
  }

  console.log(
    `[staging-smoke-artifacts] OK — published deterministic artifacts (${bundle.artifactName}, sha256=${bundle.report.reportSha256}) to ${args.outputDir}.`,
  );
  process.exit(0);
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  main();
}
