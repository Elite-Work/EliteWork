#!/usr/bin/env node
/**
 * check-openapi-client-drift.mjs (Issue #830)
 *
 * CI drift gate verifying that the generated frontend and mobile API client
 * modules are up to date with the canonical OpenAPI source
 * (`backend/src/docs/openapi.json`) without rewriting files.
 *
 * Usage:
 *   node scripts/check-openapi-client-drift.mjs
 *   node scripts/check-openapi-client-drift.mjs --root <dir> --spec <path> --targets <a,b>
 */

import { execFileSync } from "node:child_process";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const root = resolve(__dirname, "..");
const codegen = resolve(__dirname, "codegen-api-clients.mjs");

try {
  execFileSync(
    process.execPath,
    [codegen, "--check", ...process.argv.slice(2)],
    {
      cwd: root,
      stdio: "inherit",
    },
  );
} catch (err) {
  process.exit(err.status ?? 1);
}
