#!/usr/bin/env node
/**
 * check-wasm-size-budget.mjs
 *
 * Enforces a Soroban WASM artifact-size regression budget (Issue #825).
 *
 * The built WASM artifact must not exceed the configured budget (in bytes).
 * Optionally compares against a recorded baseline and fails if the artifact
 * grows by more than the allowed regression percentage.
 */

import { existsSync, readFileSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = join(HERE, "..");

const DEFAULT_WASM = join(
  ROOT_DIR,
  "contracts",
  "amana_escrow",
  "target",
  "wasm32-unknown-unknown",
  "release",
  "amana_escrow.wasm",
);
const DEFAULT_BUDGET_FILE = join(ROOT_DIR, "contracts", "amana_escrow", "wasm-size-budget.json");

const DEFAULT_BUDGET_BYTES = 512 * 1024; // 512 KiB
const DEFAULT_MAX_REGRESSION_PERCENT = 5;

export function evaluateWasmSizeBudget({
  sizeBytes,
  budgetBytes,
  baselineBytes,
  maxRegressionPercent,
}) {
  const violations = [];
  const size = Number(sizeBytes);
  const budget = Number(budgetBytes);
  const baseline = baselineBytes === undefined || baselineBytes === null ? null : Number(baselineBytes);
  const maxReg = maxRegressionPercent === undefined || maxRegressionPercent === null
    ? DEFAULT_MAX_REGRESSION_PERCENT
    : Number(maxRegressionPercent);

  if (!Number.isFinite(size) || size < 0) {
    violations.push(`Invalid artifact size: ${sizeBytes}`);
    return { compliant: false, violations, sizeBytes: size, budgetBytes: budget };
  }
  if (!Number.isFinite(budget) || budget <= 0) {
    violations.push(`Invalid budget: ${budgetBytes}`);
    return { compliant: false, violations, sizeBytes: size, budgetBytes: budget };
  }

  if (size > budget) {
    violations.push(
      `WASM artifact size ${size} bytes exceeds budget ${budget} bytes`,
    );
  }

  if (baseline !== null && Number.isFinite(baseline) && baseline > 0) {
    const allowed = baseline * (1 + maxReg / 100);
    if (size > allowed) {
      violations.push(
        `WASM artifact size ${size} bytes exceeds baseline ${baseline} bytes by more than ${maxReg}% (allowed ${Math.round(allowed)} bytes)`,
      );
    }
  }

  return {
    compliant: violations.length === 0,
    violations,
    sizeBytes: size,
    budgetBytes: budget,
    baselineBytes: baseline,
  };
}

// Aliases
export const checkWasmSizeBudget = evaluateWasmSizeBudget;
export const checkWasmSize = evaluateWasmSizeBudget;
export const checkWasmArtifactSize = evaluateWasmSizeBudget;
export const evaluateWasmSize = evaluateWasmSizeBudget;
export const validateWasmSize = evaluateWasmSizeBudget;
export default evaluateWasmSizeBudget;

function readBudgetFile(filePath) {
  try {
    const raw = JSON.parse(readFileSync(filePath, "utf8"));
    return {
      budgetBytes: raw.budgetBytes ?? raw.budget ?? raw.maxBytes ?? DEFAULT_BUDGET_BYTES,
      baselineBytes: raw.baselineBytes ?? raw.baseline ?? raw.previousSize ?? null,
      maxRegressionPercent: raw.maxRegressionPercent ?? raw.maxRegression ?? DEFAULT_MAX_REGRESSION_PERCENT,
    };
  } catch {
    return null;
  }
}

function main() {
  const args = process.argv.slice(2);
  let filePath = DEFAULT_WASM;
  let budgetBytes = Number(process.env.WASM_BUDGET_BYTES || process.env.BUNDLE_BUDGET_BYTES || "");
  let baselineBytes = process.env.WASM_BASELINE_BYTES ? Number(process.env.WASM_BASELINE_BYTES) : null;
  let maxRegressionPercent = process.env.WASM_MAX_REGRESSION_PERCENT
    ? Number(process.env.WASM_MAX_REGRESSION_PERCENT)
    : null;
  let budgetFile = process.env.WASM_BUDGET_FILE || DEFAULT_BUDGET_FILE;

  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === "--file" && args[i + 1]) { filePath = resolve(args[++i]); continue; }
    if (a === "--budget" && args[i + 1]) { budgetBytes = Number(args[++i]); continue; }
    if (a === "--baseline" && args[i + 1]) { baselineBytes = Number(args[++i]); continue; }
    if (a === "--max-regression" && args[i + 1]) { maxRegressionPercent = Number(args[++i]); continue; }
    if (a === "--budget-file" && args[i + 1]) { budgetFile = resolve(args[++i]); continue; }
    if (a.startsWith("--file=")) { filePath = resolve(a.split("=").slice(1).join("=")); continue; }
    if (a.startsWith("--budget=")) { budgetBytes = Number(a.split("=").slice(1).join("=")); continue; }
    if (a.startsWith("--baseline=")) { baselineBytes = Number(a.split("=").slice(1).join("=")); continue; }
    if (a.startsWith("--max-regression=")) { maxRegressionPercent = Number(a.split("=").slice(1).join("=")); continue; }
    if (a.startsWith("--budget-file=")) { budgetFile = resolve(a.split("=").slice(1).join("=")); continue; }
  }

  if (!Number.isFinite(budgetBytes) || budgetBytes <= 0) {
    const bf = existsSync(budgetFile) ? readBudgetFile(budgetFile) : null;
    if (bf) {
      if (!Number.isFinite(budgetBytes) || budgetBytes <= 0) budgetBytes = bf.budgetBytes;
      if (baselineBytes === null) baselineBytes = bf.baselineBytes;
      if (maxRegressionPercent === null) maxRegressionPercent = bf.maxRegressionPercent;
    }
  }
  if (!Number.isFinite(budgetBytes) || budgetBytes <= 0) budgetBytes = DEFAULT_BUDGET_BYTES;
  if (maxRegressionPercent === null) maxRegressionPercent = DEFAULT_MAX_REGRESSION_PERCENT;

  if (!existsSync(filePath)) {
    console.error(`[wasm-size-budget] WASM artifact not found: ${filePath}`);
    process.exit(2);
  }
  const sizeBytes = statSync(filePath).size;

  const result = evaluateWasmSizeBudget({ sizeBytes, budgetBytes, baselineBytes, maxRegressionPercent });
  if (!result.compliant) {
    console.error(`[wasm-size-budget] Budget exceeded:`);
    for (const v of result.violations) console.error(`  - ${v}`);
    process.exit(1);
  }
  console.log(
    `[wasm-size-budget] OK — ${result.sizeBytes} bytes within budget ${result.budgetBytes} bytes.`,
  );
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main();
}
