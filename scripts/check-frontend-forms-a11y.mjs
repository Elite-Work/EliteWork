#!/usr/bin/env node
/**
 * check-frontend-forms-a11y.mjs
 *
 * Deterministic CI gate verifying that every key frontend form is protected by
 * automated accessibility (`jest-axe`) checks and satisfies static form-control
 * labeling invariants:
 *
 *   1. Every production `<form>` component under `frontend/src/` (excluding
 *      `dev-test/` and test files) must be registered in `KEY_FRONTEND_FORMS`.
 *   2. Every registered key form source file must exist and have no unlabelled
 *      `<input>`, `<select>`, or `<textarea>` controls (each control must be
 *      wrapped in `<FormField label=...>`, paired with `<label htmlFor=...>`,
 *      nested inside `<label>...</label>`, or provide `aria-label` /
 *      `aria-labelledby`).
 *   3. Every registered key form must have a paired automated accessibility
 *      test under `frontend/src/__tests__/accessibility/` that imports
 *      `jest-axe`, invokes `axe(...)`, asserts no blocking violations, and
 *      references the target form/component.
 *   4. `.github/workflows/ci.yml` must execute both this gate and the blocking
 *      `src/__tests__/accessibility` axe test suite inside the `frontend` job
 *      without `continue-on-error: true`.
 *
 * Usage:
 *   node scripts/check-frontend-forms-a11y.mjs
 *   node scripts/check-frontend-forms-a11y.mjs --root /path/to/repo --json out.json
 *
 * Exit codes:
 *   0 — all key frontend forms pass automated accessibility verification
 *   1 — one or more accessibility coverage or labeling violations found
 */

import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const DEFAULT_ROOT = resolve(__dirname, "..");

/**
 * Canonical registry of key frontend forms and their paired automated axe
 * accessibility tests. Adding a new production `<form>` under `frontend/src/`
 * requires registering it here alongside a matching `jest-axe` test suite.
 */
export const KEY_FRONTEND_FORMS = [
  {
    id: "trade-creation-wizard",
    name: "Trade Creation Wizard (Details & Negotiation)",
    formFiles: [
      "frontend/src/app/trades/create/steps/Step1Details.tsx",
      "frontend/src/app/trades/create/steps/Step2Negotiation.tsx",
    ],
    testFile: "frontend/src/__tests__/accessibility/tradeWizard.axe.test.tsx",
    requiredImportPattern: /@\/app\/trades\/create\/page|CreateTradePage/,
  },
  {
    id: "cooperative-pilot-registration",
    name: "Cooperative Pilot Registration Form",
    formFiles: ["frontend/src/app/cooperative/page.tsx"],
    testFile: "frontend/src/__tests__/accessibility/keyForms.axe.test.tsx",
    requiredImportPattern: /@\/app\/cooperative\/page|CooperativePage/,
  },
  {
    id: "cooperative-bulk-import",
    name: "Cooperative Bulk Import Form",
    formFiles: ["frontend/src/app/cooperative/bulk-import/page.tsx"],
    testFile:
      "frontend/src/__tests__/accessibility/cooperativeBulkImport.axe.test.tsx",
    requiredImportPattern:
      /@\/app\/cooperative\/bulk-import\/page|CooperativeBulkImportPage/,
  },
  {
    id: "driver-manifest",
    name: "Driver Manifest Form",
    formFiles: ["frontend/src/components/ui/DriverManifestForm.tsx"],
    testFile: "frontend/src/__tests__/accessibility/keyForms.axe.test.tsx",
    requiredImportPattern:
      /@\/components\/ui\/DriverManifestForm|DriverManifestForm/,
  },
  {
    id: "stream-clawback",
    name: "Admin Stream Clawback Form",
    formFiles: ["frontend/src/components/admin/StreamClawbackForm.tsx"],
    testFile:
      "frontend/src/__tests__/accessibility/clawbackModal.a11y.test.tsx",
    requiredImportPattern:
      /@\/components\/admin\/StreamClawbackForm|StreamClawbackForm/,
  },
  {
    id: "settings-preferences",
    name: "Settings Preferences Form",
    formFiles: ["frontend/src/app/settings/page.tsx"],
    testFile: "frontend/src/__tests__/accessibility/settings.axe.test.tsx",
    requiredImportPattern: /@\/app\/settings\/page|SettingsPage/,
  },
  {
    id: "vault-dispute-modal",
    name: "Vault Manage Dispute Form",
    formFiles: ["frontend/src/app/vault/manage/page.tsx"],
    testFile: "frontend/src/__tests__/accessibility/vaultManage.axe.test.tsx",
    requiredImportPattern: /@\/app\/vault\/manage\/page|VaultManagePage/,
  },
];

function toPosix(p) {
  return p.split("\\").join("/");
}

/**
 * Recursively discovers production JSX/TSX files containing a `<form` element
 * under `frontend/src/`, skipping tests, stories, and `dev-test/`.
 *
 * @param {string} rootDir
 * @returns {string[]} sorted repo-relative POSIX file paths
 */
export function discoverFormFiles(rootDir) {
  const srcDir = join(rootDir, "frontend", "src");
  if (!existsSync(srcDir)) return [];

  const found = [];

  function walk(dir) {
    for (const entry of readdirSync(dir).sort()) {
      const full = join(dir, entry);
      const stat = statSync(full);
      if (stat.isDirectory()) {
        if (entry === "__tests__" || entry === "dev-test" || entry === "stubs") {
          continue;
        }
        walk(full);
        continue;
      }
      if (!/\.(tsx|jsx)$/.test(entry)) continue;
      if (/\.(test|spec|stories)\.(tsx|jsx)$/.test(entry)) continue;

      const content = readFileSync(full, "utf8");
      if (/<form[\s>]/.test(content)) {
        found.push(toPosix(relative(rootDir, full)));
      }
    }
  }

  walk(srcDir);
  return found.sort();
}

/**
 * Computes the 1-based line number for a character offset in `text`.
 */
function lineOf(text, offset) {
  let line = 1;
  for (let i = 0; i < offset; i++) {
    if (text.charCodeAt(i) === 10) line++;
  }
  return line;
}

/**
 * Finds the end index (`>`) of an opening JSX tag starting at `startIndex`,
 * respecting quoted strings and nested `{ ... }` expressions (including `=>`).
 */
function findOpeningTagEnd(source, startIndex) {
  let braceDepth = 0;
  let quote = null;

  for (let i = startIndex; i < source.length; i++) {
    const ch = source[i];
    const prev = i > 0 ? source[i - 1] : "";

    if (quote) {
      if (ch === quote && prev !== "\\") quote = null;
      continue;
    }
    if (ch === '"' || ch === "'" || ch === "`") {
      quote = ch;
      continue;
    }
    if (ch === "{") {
      braceDepth++;
      continue;
    }
    if (ch === "}") {
      if (braceDepth > 0) braceDepth--;
      continue;
    }
    if (ch === ">" && braceDepth === 0) {
      return i;
    }
  }
  return -1;
}

/**
 * Collects `[start, end]` character ranges of `<TagName ...>...</TagName>`
 * blocks (e.g. `FormField` or `label`) so controls inside them can be detected.
 */
function findWrappedRanges(source, tagName, requireAttrRegex = null) {
  const ranges = [];
  const openRegex = new RegExp(`<${tagName}(?=[\\s>])`, "g");
  const closeToken = `</${tagName}>`;
  let match;

  while ((match = openRegex.exec(source)) !== null) {
    const tagEnd = findOpeningTagEnd(source, match.index);
    if (tagEnd === -1) continue;
    const openTag = source.slice(match.index, tagEnd + 1);
    if (openTag.endsWith("/>")) continue;
    if (requireAttrRegex && !requireAttrRegex.test(openTag)) continue;

    const closeIndex = source.indexOf(closeToken, tagEnd + 1);
    if (closeIndex !== -1) {
      ranges.push([tagEnd + 1, closeIndex]);
    }
  }
  return ranges;
}

/**
 * Checks every `<input>`, `<select>`, and `<textarea>` in a form source file
 * for an accessible label association.
 *
 * @param {string} filePath repo-relative path for diagnostics
 * @param {string} content JSX/TSX source text
 * @returns {{ controlCount: number, violations: Array<{file: string, line: number, tag: string, message: string}> }}
 */
export function auditFormSourceA11y(filePath, content) {
  const violations = [];

  // Collect all `<label htmlFor="id">` and `<label htmlFor={ident}>` targets.
  const htmlForTargets = new Set();
  const labelForRegex =
    /<label\b[^>]*\bhtmlFor\s*=\s*(?:"([^"]+)"|'([^']+)'|\{\s*([A-Za-z_$][A-Za-z0-9_$.]*)\s*\}|\{\s*`([^`]+)`\s*\})/gs;
  let m;
  while ((m = labelForRegex.exec(content)) !== null) {
    const target = m[1] ?? m[2] ?? m[3] ?? m[4];
    if (target) htmlForTargets.add(target.trim());
  }

  const formFieldRanges = findWrappedRanges(content, "FormField", /\blabel\s*=/);
  const labelRanges = findWrappedRanges(content, "label");

  const inRanges = (offset, ranges) =>
    ranges.some(([start, end]) => offset >= start && offset <= end);

  const controlRegex = /<(input|select|textarea)(?=[\s/>])/g;
  let controlCount = 0;

  while ((m = controlRegex.exec(content)) !== null) {
    const tag = m[1];
    const start = m.index;
    const end = findOpeningTagEnd(content, start);
    if (end === -1) continue;

    const openTag = content.slice(start, end + 1);

    // Hidden inputs are not interactive controls and do not require labels.
    if (tag === "input" && /\btype\s*=\s*(?:"hidden"|'hidden'|\{\s*["']hidden["']\s*\})/.test(openTag)) {
      continue;
    }

    controlCount++;

    const hasAriaLabel =
      /\baria-label\s*=\s*(?:"[^"]+"|'[^']+'|\{[^}]+\})/.test(openTag) ||
      /\baria-labelledby\s*=\s*(?:"[^"]+"|'[^']+'|\{[^}]+\})/.test(openTag);

    const idMatch = openTag.match(
      /\bid\s*=\s*(?:"([^"]+)"|'([^']+)'|\{\s*([A-Za-z_$][A-Za-z0-9_$.]*)\s*\}|\{\s*`([^`]+)`\s*\})/,
    );
    const controlId = idMatch
      ? (idMatch[1] ?? idMatch[2] ?? idMatch[3] ?? idMatch[4])?.trim()
      : null;

    const hasMatchingLabel = Boolean(controlId && htmlForTargets.has(controlId));
    const insideFormField = inRanges(start, formFieldRanges);
    const insideLabel = inRanges(start, labelRanges);

    if (!hasAriaLabel && !hasMatchingLabel && !insideFormField && !insideLabel) {
      const line = lineOf(content, start);
      const idHint = controlId
        ? `id="${controlId}" has no matching <label htmlFor="${controlId}">`
        : "control has no id paired with a <label htmlFor>, no <FormField label=...>, and no aria-label/aria-labelledby";
      violations.push({
        file: filePath,
        line,
        tag,
        message: `${filePath}:${line} <${tag}> is missing an accessible label (${idHint}). Wrap it in <FormField label="..."> or pair it with <label htmlFor="..."> / aria-label.`,
      });
    }
  }

  return { controlCount, violations };
}

/**
 * Verifies that an accessibility test file uses `jest-axe` and audits the
 * registered form component.
 *
 * @param {string} testFile repo-relative path
 * @param {string} content test file source text
 * @param {object} formEntry entry from KEY_FRONTEND_FORMS
 * @returns {string[]} actionable diagnostic strings
 */
export function auditA11yTestFile(testFile, content, formEntry) {
  const issues = [];

  if (!/from\s+["']jest-axe["']/.test(content)) {
    issues.push(
      `${testFile}: must import \`axe\` from \`jest-axe\` to run automated WCAG checks for ${formEntry.name}.`,
    );
  }
  if (!/\baxe\s*\(/.test(content)) {
    issues.push(
      `${testFile}: does not invoke \`axe(...)\` for ${formEntry.name}.`,
    );
  }
  const hasViolationAssertion =
    /toHaveNoViolations\s*\(\s*\)/.test(content) ||
    (/results\.violations/.test(content) && /critical/.test(content));
  if (!hasViolationAssertion) {
    issues.push(
      `${testFile}: must assert \`toHaveNoViolations()\` (or block critical/serious \`results.violations\`) for ${formEntry.name}.`,
    );
  }
  if (
    formEntry.requiredImportPattern &&
    !formEntry.requiredImportPattern.test(content)
  ) {
    issues.push(
      `${testFile}: does not appear to import or render ${formEntry.name} (expected match for ${formEntry.requiredImportPattern}).`,
    );
  }

  return issues;
}

/**
 * Verifies `.github/workflows/ci.yml` executes both the deterministic form a11y
 * gate and the blocking `src/__tests__/accessibility` axe suite inside the
 * `frontend` job without `continue-on-error: true`.
 *
 * @param {string} ciContent raw YAML of `.github/workflows/ci.yml`
 * @returns {string[]} actionable diagnostic strings
 */
export function auditCiWorkflow(ciContent) {
  const issues = [];

  const frontendJobMatch = ciContent.match(
    /^  frontend:\n([\s\S]*?)(?=^  [a-zA-Z0-9_-]+:\n|\Z)/m,
  );
  if (!frontendJobMatch) {
    issues.push(
      ".github/workflows/ci.yml: missing `frontend` job definition.",
    );
    return issues;
  }

  const frontendJob = frontendJobMatch[1];

  if (!frontendJob.includes("check-frontend-forms-a11y.mjs")) {
    issues.push(
      ".github/workflows/ci.yml: `frontend` job must run `node ../scripts/check-frontend-forms-a11y.mjs` to enforce key form accessibility coverage.",
    );
  }

  if (!frontendJob.includes("src/__tests__/accessibility")) {
    issues.push(
      ".github/workflows/ci.yml: `frontend` job must run the blocking `src/__tests__/accessibility` axe test suite.",
    );
  }

  // Ensure neither accessibility step uses `continue-on-error: true`.
  const steps = frontendJob.split(/\n      - name:/);
  for (const step of steps) {
    if (
      (step.includes("check-frontend-forms-a11y.mjs") ||
        step.includes("src/__tests__/accessibility")) &&
      /continue-on-error:\s*true/.test(step)
    ) {
      issues.push(
        ".github/workflows/ci.yml: accessibility audit steps inside `frontend` must be blocking (remove `continue-on-error: true`).",
      );
    }
  }

  return issues;
}

/**
 * Renders a deterministic Markdown summary table for GitHub Actions step summaries.
 */
export function renderSummaryMarkdown(result) {
  const lines = [
    "### Frontend Key Forms Accessibility Verification",
    "",
    `Status: ${result.ok ? "✅ Passed" : "❌ Failed"} (${result.formsChecked.length} key form(s) checked, ${result.diagnostics.length} diagnostic(s))`,
    "",
    "| Form | Source File(s) | Automated Axe Test | Controls Checked | Status |",
    "|---|---|---|---:|---|",
  ];

  for (const form of result.formsChecked) {
    const filesCell = form.formFiles.map((f) => `\`${f}\``).join("<br>");
    lines.push(
      `| ${form.name} | ${filesCell} | \`${form.testFile}\` | ${form.controlCount} | ${form.ok ? "✅ Pass" : "❌ Fail"} |`,
    );
  }

  if (result.diagnostics.length > 0) {
    lines.push("", "#### Actionable Diagnostics", "");
    for (const diag of result.diagnostics) {
      lines.push(`- ${diag}`);
    }
  }

  return lines.join("\n");
}

/**
 * Evaluates all key frontend form accessibility invariants against a repo root.
 *
 * @param {object} [options]
 * @param {string} [options.rootDir]
 * @param {Array} [options.forms]
 * @param {boolean} [options.checkCiWorkflow]
 */
export function evaluateFrontendFormsA11y({
  rootDir = DEFAULT_ROOT,
  forms = KEY_FRONTEND_FORMS,
  checkCiWorkflow = true,
} = {}) {
  const diagnostics = [];
  const registeredFormFiles = new Set();
  const formsChecked = [];

  for (const formEntry of forms) {
    const formDiagnostics = [];
    let controlCount = 0;

    for (const relFormFile of formEntry.formFiles) {
      registeredFormFiles.add(relFormFile);
      const absFormFile = join(rootDir, relFormFile);
      if (!existsSync(absFormFile)) {
        formDiagnostics.push(
          `Registered key form file is missing: ${relFormFile} (update KEY_FRONTEND_FORMS in scripts/check-frontend-forms-a11y.mjs if renamed).`,
        );
        continue;
      }

      const content = readFileSync(absFormFile, "utf8");
      const audit = auditFormSourceA11y(relFormFile, content);
      controlCount += audit.controlCount;
      for (const v of audit.violations) {
        formDiagnostics.push(v.message);
      }
    }

    const absTestFile = join(rootDir, formEntry.testFile);
    if (!existsSync(absTestFile)) {
      formDiagnostics.push(
        `Missing automated accessibility test for ${formEntry.name}: expected ${formEntry.testFile}.`,
      );
    } else {
      const testContent = readFileSync(absTestFile, "utf8");
      formDiagnostics.push(
        ...auditA11yTestFile(formEntry.testFile, testContent, formEntry),
      );
    }

    diagnostics.push(...formDiagnostics);
    formsChecked.push({
      id: formEntry.id,
      name: formEntry.name,
      formFiles: [...formEntry.formFiles],
      testFile: formEntry.testFile,
      controlCount,
      ok: formDiagnostics.length === 0,
      diagnostics: formDiagnostics,
    });
  }

  const discoveredFormFiles = discoverFormFiles(rootDir);
  const uncoveredFormFiles = discoveredFormFiles.filter(
    (file) => !registeredFormFiles.has(file),
  );
  for (const uncovered of uncoveredFormFiles) {
    diagnostics.push(
      `Uncovered frontend form detected: ${uncovered}. Add an automated jest-axe test under frontend/src/__tests__/accessibility/ and register the form in KEY_FRONTEND_FORMS (scripts/check-frontend-forms-a11y.mjs).`,
    );
  }

  if (checkCiWorkflow) {
    const ciPath = join(rootDir, ".github", "workflows", "ci.yml");
    if (!existsSync(ciPath)) {
      diagnostics.push(
        ".github/workflows/ci.yml not found; cannot verify CI accessibility gate wiring.",
      );
    } else {
      const ciContent = readFileSync(ciPath, "utf8");
      diagnostics.push(...auditCiWorkflow(ciContent));
    }
  }

  const result = {
    ok: diagnostics.length === 0,
    formsChecked,
    discoveredFormFiles,
    uncoveredFormFiles,
    diagnostics,
  };
  result.summaryMarkdown = renderSummaryMarkdown(result);
  return result;
}

export function parseArgs(argv) {
  const args = {
    rootDir: DEFAULT_ROOT,
    jsonPath: null,
    checkCiWorkflow: true,
    writeStepSummary: true,
  };

  for (let i = 2; i < argv.length; i++) {
    const token = argv[i];
    if (token === "--root") {
      args.rootDir = resolve(argv[++i]);
    } else if (token === "--json") {
      args.jsonPath = resolve(argv[++i]);
    } else if (token === "--no-ci-check") {
      args.checkCiWorkflow = false;
    } else if (token === "--no-step-summary") {
      args.writeStepSummary = false;
    } else {
      throw new Error(`Unknown argument: ${token}`);
    }
  }

  return args;
}

export function main(argv = process.argv) {
  let args;
  try {
    args = parseArgs(argv);
  } catch (err) {
    console.error(`[frontend-forms-a11y] ERROR: ${err.message}`);
    process.exit(2);
  }

  const result = evaluateFrontendFormsA11y({
    rootDir: args.rootDir,
    checkCiWorkflow: args.checkCiWorkflow,
  });

  if (args.jsonPath) {
    mkdirSync(dirname(args.jsonPath), { recursive: true });
    writeFileSync(args.jsonPath, JSON.stringify(result, null, 2) + "\n", "utf8");
  }

  if (args.writeStepSummary && process.env.GITHUB_STEP_SUMMARY) {
    appendFileSync(
      process.env.GITHUB_STEP_SUMMARY,
      result.summaryMarkdown + "\n",
    );
  }

  if (!result.ok) {
    console.error(
      `[frontend-forms-a11y] FAILED — ${result.diagnostics.length} accessibility gate violation(s):`,
    );
    for (const diag of result.diagnostics) {
      console.error(`  - ${diag}`);
    }
    process.exit(1);
  }

  console.log(
    `[frontend-forms-a11y] OK — verified ${result.formsChecked.length} key frontend form(s) (${result.discoveredFormFiles.length} <form> file(s) discovered) with automated axe checks.`,
  );
  process.exit(0);
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  main();
}
