#!/usr/bin/env node
/**
 * check-openapi-breaking-changes.mjs
 *
 * Detects breaking changes in the OpenAPI specification against the previously
 * released specification (Issue #822).
 */

import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = join(HERE, "..");

const DEFAULT_CURRENT = join(ROOT_DIR, "backend", "src", "docs", "openapi.json");
const DEFAULT_BASELINE = join(ROOT_DIR, "backend", "src", "docs", "openapi.released.json");

export function collectPaths(spec) {
  return spec && typeof spec === "object" ? spec.paths || {} : {};
}

export function collectSchemas(spec) {
  const comps = spec && spec.components && spec.components.schemas;
  return comps && typeof comps === "object" ? comps : {};
}

function methodKeys(pathItem) {
  const methods = ["get", "post", "put", "patch", "delete", "options", "head", "trace"];
  return methods.filter((m) => pathItem && typeof pathItem[m] === "object");
}

function paramKey(p) {
  return `${p && p.in ? p.in : "?"}:${p && p.name ? p.name : "?"}`;
}

function schemaSignature(schema) {
  if (schema === null || schema === undefined) return "null";
  if (typeof schema !== "object") return String(schema);
  if (Array.isArray(schema)) return "array:" + schema.map(schemaSignature).join(",");
  const type = schema.type || (schema.properties ? "object" : schema.items ? "array" : "unknown");
  const props = schema.properties
    ? Object.keys(schema.properties).sort().join(",")
    : "";
  const required = Array.isArray(schema.required) ? schema.required.slice().sort().join(",") : "";
  const items = schema.items ? schemaSignature(schema.items) : "";
  return `${type}|props=${props}|req=${required}|items=${items}|enum=${Array.isArray(schema.enum) ? schema.enum.join(",") : ""}`;
}

export function detectBreakingOpenApiChanges(baseline, current) {
  const breaking = [];
  const basePaths = collectPaths(baseline);
  const currPaths = collectPaths(current);

  // Removed paths
  for (const p of Object.keys(basePaths)) {
    if (!(p in currPaths)) {
      breaking.push(`Removed path: ${p}`);
    }
  }

  for (const p of Object.keys(currPaths)) {
    if (!(p in basePaths)) continue;
    const baseItem = basePaths[p] || {};
    const currItem = currPaths[p] || {};

    // Removed methods
    for (const m of methodKeys(baseItem)) {
      if (!methodKeys(currItem).includes(m)) {
        breaking.push(`Removed method: ${m.toUpperCase()} ${p}`);
      }
    }

    for (const m of methodKeys(currItem)) {
      if (!methodKeys(baseItem).includes(m)) continue;
      const baseOp = baseItem[m] || {};
      const currOp = currItem[m] || {};

      // Parameters: removed or newly required
      const baseParams = Array.isArray(baseOp.parameters) ? baseOp.parameters : [];
      const currParams = Array.isArray(currOp.parameters) ? currOp.parameters : [];
      const currParamKeys = new Set(currParams.map(paramKey));
      for (const bp of baseParams) {
        if (!currParamKeys.has(paramKey(bp))) {
          breaking.push(`Removed parameter: ${paramKey(bp)} on ${m.toUpperCase()} ${p}`);
        }
      }
      for (const cp of currParams) {
        const baseMatch = baseParams.find((bp) => paramKey(bp) === paramKey(cp));
        if (baseMatch && !baseMatch.required && cp.required) {
          breaking.push(`Parameter became required: ${paramKey(cp)} on ${m.toUpperCase()} ${p}`);
        }
        if (baseMatch && baseMatch.schema && cp.schema) {
          const bs = schemaSignature(baseMatch.schema);
          const cs = schemaSignature(cp.schema);
          if (bs !== cs) {
            breaking.push(`Parameter schema changed: ${paramKey(cp)} on ${m.toUpperCase()} ${p} (${bs} -> ${cs})`);
          }
        }
      }

      // Response status codes removed
      const baseResponses = (baseOp.responses && typeof baseOp.responses === "object") ? baseOp.responses : {};
      const currResponses = (currOp.responses && typeof currOp.responses === "object") ? currOp.responses : {};
      for (const code of Object.keys(baseResponses)) {
        if (!(code in currResponses)) {
          breaking.push(`Removed response: ${code} on ${m.toUpperCase()} ${p}`);
        }
      }

      // Request body required flipped
      const baseBody = baseOp.requestBody;
      const currBody = currOp.requestBody;
      if (baseBody && currBody) {
        if (!baseBody.required && currBody.required) {
          breaking.push(`Request body became required: ${m.toUpperCase()} ${p}`);
        }
      }
      if (baseBody && !currBody) {
        breaking.push(`Removed request body: ${m.toUpperCase()} ${p}`);
      }
    }
  }

  // Schemas: removed or narrowed
  const baseSchemas = collectSchemas(baseline);
  const currSchemas = collectSchemas(current);
  for (const name of Object.keys(baseSchemas)) {
    if (!(name in currSchemas)) {
      breaking.push(`Removed schema: ${name}`);
      continue;
    }
    const baseSig = schemaSignature(baseSchemas[name]);
    const currSig = schemaSignature(currSchemas[name]);
    if (baseSig !== currSig) {
      // Determine if narrowing: removed properties
      const baseProps = (baseSchemas[name] && baseSchemas[name].properties) || {};
      const currProps = (currSchemas[name] && currSchemas[name].properties) || {};
      for (const prop of Object.keys(baseProps)) {
        if (!(prop in currProps)) {
          breaking.push(`Removed property: ${name}.${prop}`);
        }
      }
      // type change
      if (baseSchemas[name].type && currSchemas[name].type && baseSchemas[name].type !== currSchemas[name].type) {
        breaking.push(`Changed type: ${name} (${baseSchemas[name].type} -> ${currSchemas[name].type})`);
      }
    }
  }

  return { breaking, count: breaking.length };
}

// Aliases
export const detectBreakingChanges = detectBreakingOpenApiChanges;
export const findBreakingChanges = detectBreakingOpenApiChanges;
export const compareOpenApi = detectBreakingOpenApiChanges;
export const checkOpenApiBreakingChanges = detectBreakingOpenApiChanges;
export const evaluateOpenApiChanges = detectBreakingOpenApiChanges;
export const getBreakingChanges = detectBreakingOpenApiChanges;
export const diffOpenApi = detectBreakingOpenApiChanges;
export default detectBreakingOpenApiChanges;

function readJson(filePath) {
  return JSON.parse(readFileSync(filePath, "utf8"));
}

function main() {
  const args = process.argv.slice(2);
  let currentPath = DEFAULT_CURRENT;
  let baselinePath = DEFAULT_BASELINE;
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === "--current" && args[i + 1]) { currentPath = resolve(args[++i]); continue; }
    if (a === "--baseline" && args[i + 1]) { baselinePath = resolve(args[++i]); continue; }
    if (a.startsWith("--current=")) { currentPath = resolve(a.split("=").slice(1).join("=")); continue; }
    if (a.startsWith("--baseline=")) { baselinePath = resolve(a.split("=").slice(1).join("=")); continue; }
  }
  if (process.env.OPENAPI_CURRENT) currentPath = resolve(process.env.OPENAPI_CURRENT);
  if (process.env.OPENAPI_BASELINE || process.env.OPENAPI_RELEASED) {
    baselinePath = resolve(process.env.OPENAPI_BASELINE || process.env.OPENAPI_RELEASED);
  }

  let baseline, current;
  try {
    baseline = readJson(baselinePath);
  } catch (err) {
    console.error(`[openapi-breaking-changes] Could not read baseline ${baselinePath}: ${err.message}`);
    process.exit(2);
  }
  try {
    current = readJson(currentPath);
  } catch (err) {
    console.error(`[openapi-breaking-changes] Could not read current ${currentPath}: ${err.message}`);
    process.exit(2);
  }

  const result = detectBreakingOpenApiChanges(baseline, current);
  if (result.count > 0) {
    console.error(`[openapi-breaking-changes] ${result.count} breaking change(s) detected:`);
    for (const b of result.breaking) console.error(`  - ${b}`);
    process.exit(1);
  }
  console.log(`[openapi-breaking-changes] OK — no breaking changes detected.`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main();
}
