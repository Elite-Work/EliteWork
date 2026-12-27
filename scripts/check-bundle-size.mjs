#!/usr/bin/env node
/**
 * check-frontend-bundle-size.mjs
 *
 * Enforces a maximum production frontend bundle size (Issue #824).
 *
 * Sums the built client chunks under frontend/.next/static/chunks and fails
 * when the total exceeds the configured budget.
 */

import { existsSync, readdirSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = join(HERE, "..");

const DEFAULT_CHUNKS_DIR = join(ROOT_DIR, "frontend", ".next", "static", "chunks");
const DEFAULT_BUDGET_BYTES = 3 * 1024 * 1024; // 3 MiB

export function sumBundleBytes(fileEntries) {
  let total = 0;
  for (const e of fileEntries || []) {
    if (e && e.isFile && (e.name.endsWith(".js") || e.name.endsWith(".css"))) {
      total += Number(e.size || 0);
    }
  }
  return total;
}

export function evaluateFrontendBundleSize({ totalBytes, budgetBytes }) {
  const violations = [];
  const total = Number(totalBytes);
  const budget = Number(budgetBytes);
  if (!Number.isFinite(total) || total < 0) {
    violations.push(`Invalid total bundle size: ${totalBytes}`);
  }
  if (!Number.isFinite(budget) || budget <= 0) {
    violations.push(`Invalid bundle budget: ${budgetBytes}`);
  }
  if (violations.length === 0 && total > budget) {
    violations.push(`Frontend bundle size ${total} bytes exceeds budget ${budget} bytes`);
  }
  return {
    compliant: violations.length === 0,
    violations,
    totalBytes: total,
    budgetBytes: budget,
  };
}

// Aliases
export const checkFrontendBundleSize = evaluateFrontendBundleSize;
export const checkBundleSize = evaluateFrontendBundleSize;
export const checkBundleBudget = evaluateFrontendBundleSize;
export const validateFrontendBundleSize = evaluateFrontendBundleSize;
export default evaluateFrontendBundleSize;

function collectChunkEntries(chunksDir) {
  if (!existsSync(chunksDir)) return null;
  return readdirSync(chunksDir, { withFileTypes: true }).map((entry) => {
    if (!entry.isFile()) return { isFile: false, name: entry.name, size: 0 };
    const size = statSync(join(chunksDir, entry.name)).size;
    return { isFile: true, name: entry.name, size };
  });
}

function main() {
  const args = process.argv.slice(2);
  let chunksDir = DEFAULT_CHUNKS_DIR;
  let budgetBytes = Number(process.env.BUNDLE_BUDGET_BYTES || process.env.FRONTEND_BUNDLE_BUDGET_BYTES || "");
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === "--dir" && args[i + 1]) { chunksDir = resolve(args[++i]); continue; }
    if (a === "--budget" && args[i + 1]) { budgetBytes = Number(args[++i]); continue; }
    if (a.startsWith("--dir=")) { chunksDir = resolve(a.split("=").slice(1).join("=")); continue; }
    if (a.startsWith("--budget=")) { budgetBytes = Number(a.split("=").slice(1).join("=")); continue; }
  }
  if (!Number.isFinite(budgetBytes) || budgetBytes <= 0) budgetBytes = DEFAULT_BUDGET_BYTES;

  const entries = collectChunkEntries(chunksDir);
  if (entries === null) {
    console.error(`[frontend-bundle-size] Chunks directory not found: ${chunksDir}. Run the production build first.`);
    process.exit(2);
  }
  const totalBytes = sumBundleBytes(entries);
  const result = evaluateFrontendBundleSize({ totalBytes, budgetBytes });
  if (!result.compliant) {
    console.error(`[frontend-bundle-size] Budget exceeded:`);
    for (const v of result.violations) console.error(`  - ${v}`);
    process.exit(1);
  }
  console.log(`[frontend-bundle-size] OK — ${result.totalBytes} bytes within budget ${result.budgetBytes} bytes.`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main();
}
