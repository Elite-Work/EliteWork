#!/usr/bin/env node
/**
 * check-migration-compat.mjs
 *
 * Validates backend Prisma migration compatibility (Issue #823).
 *
 * Ensures the migration directory is well-formed and ordered so that
 * `prisma migrate deploy` can run against a disposable database without
 * manual intervention: each migration has a timestamped directory with a
 * migration.sql file, timestamps are unique and non-decreasing.
 */

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = join(HERE, "..");

const DEFAULT_MIGRATIONS_DIR = join(ROOT_DIR, "backend", "prisma", "migrations");

export function evaluateMigrationCompat({ migrationDirs }) {
  const violations = [];
  const dirs = Array.isArray(migrationDirs) ? migrationDirs.slice() : [];
  if (dirs.length === 0) {
    violations.push("No migration directories found");
    return { compliant: false, violations, count: 0 };
  }

  // Each entry: { name, hasSql, timestamp }
  const parsed = [];
  for (const d of dirs) {
    const name = typeof d === "string" ? d : (d && d.name) || "";
    const hasSql = typeof d === "string" ? true : !!(d && d.hasSql);
    const m = name.match(/^(\d{14})_/);
    if (!m) {
      violations.push(`Migration directory name is not timestamped: ${name}`);
      continue;
    }
    if (!hasSql) {
      violations.push(`Migration is missing migration.sql: ${name}`);
    }
    parsed.push({ name, timestamp: m[1] });
  }

  // Unique timestamps
  const tsSet = new Set();
  for (const p of parsed) {
    if (tsSet.has(p.timestamp)) {
      violations.push(`Duplicate migration timestamp: ${p.timestamp}`);
    }
    tsSet.add(p.timestamp);
  }

  // Non-decreasing order
  const sorted = parsed.map((p) => p.timestamp).slice().sort();
  const actual = parsed.map((p) => p.timestamp);
  for (let i = 0; i < actual.length; i++) {
    if (actual[i] !== sorted[i]) {
      violations.push("Migrations are not in chronological order");
      break;
    }
  }

  return {
    compliant: violations.length === 0,
    violations,
    count: parsed.length,
  };
}

// Aliases
export const checkMigrationCompat = evaluateMigrationCompat;
export const checkMigrationCompatibility = evaluateMigrationCompat;
export const checkMigrations = evaluateMigrationCompat;
export const validateMigrationCompat = evaluateMigrationCompat;
export default evaluateMigrationCompat;

function collectMigrationDirs(migrationsDir) {
  if (!existsSync(migrationsDir)) return null;
  return readdirSync(migrationsDir, { withFileTypes: true })
    .filter((e) => e.isDirectory())
    .map((e) => {
      const full = join(migrationsDir, e.name);
      const hasSql = existsSync(join(full, "migration.sql"));
      return { name: e.name, hasSql };
    });
}

function main() {
  const args = process.argv.slice(2);
  let migrationsDir = DEFAULT_MIGRATIONS_DIR;
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === "--dir" && args[i + 1]) { migrationsDir = resolve(args[++i]); continue; }
    if (a.startsWith("--dir=")) { migrationsDir = resolve(a.split("=").slice(1).join("=")); continue; }
  }
  if (process.env.MIGRATIONS_DIR) migrationsDir = resolve(process.env.MIGRATIONS_DIR);

  const dirs = collectMigrationDirs(migrationsDir);
  if (dirs === null) {
    console.error(`[migration-compat] Migrations directory not found: ${migrationsDir}`);
    process.exit(2);
  }
  const result = evaluateMigrationCompat({ migrationDirs: dirs });
  if (!result.compliant) {
    console.error(`[migration-compat] Compatibility issues:`);
    for (const v of result.violations) console.error(`  - ${v}`);
    process.exit(1);
  }
  console.log(`[migration-compat] OK — ${result.count} migration(s) valid.`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main();
}
