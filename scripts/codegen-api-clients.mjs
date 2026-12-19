#!/usr/bin/env node
/**
 * codegen-api-clients.mjs (Issue #830)
 *
 * Deterministically generates typed API client operation manifests and schema
 * definitions for the frontend and mobile clients directly from the canonical
 * OpenAPI source (`backend/src/docs/openapi.json`), and checks for drift in CI
 * without relying on external codegen binaries or production services.
 *
 * Usage:
 *   node scripts/codegen-api-clients.mjs               # generate/update clients
 *   node scripts/codegen-api-clients.mjs --check       # verify no drift (exit 1 on mismatch)
 *   node scripts/codegen-api-clients.mjs --spec <path> --targets <a,b> [--check]
 *
 * Exit codes:
 *   0 — generated clients written or verified in sync with OpenAPI source
 *   1 — OpenAPI source invalid or generated API client drifted
 *   2 — invalid CLI arguments
 */

import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
export const DEFAULT_ROOT = resolve(__dirname, "..");

export const DEFAULT_SPEC_REL = "backend/src/docs/openapi.json";
export const DEFAULT_CLIENT_TARGETS = [
  "frontend/src/lib/api/generated/openapi-client.generated.ts",
  "mobile/src/api/generated/openapi-client.generated.ts",
];

const HTTP_METHODS = [
  "get",
  "post",
  "put",
  "patch",
  "delete",
  "head",
  "options",
];

const JS_IDENT_RE = /^[A-Za-z_$][A-Za-z0-9_$]*$/;

/**
 * Matches the deterministic operationId derivation in `backend/src/index.ts`.
 */
export function deriveOperationId(method, apiPath) {
  const safePath = apiPath
    .replace(/[{}]/g, "")
    .replace(/[^a-zA-Z0-9_/]/g, "_")
    .replace(/\/+/g, ".")
    .replace(/^\.|\.$/g, "")
    .replace(/\.+/g, ".");
  return `${method.toLowerCase()}${safePath ? `.${safePath}` : ""}`;
}

/**
 * Recursively sorts object keys for canonical hashing so formatting-only noise
 * does not alter the semantic OpenAPI fingerprint.
 */
function canonicalize(value) {
  if (Array.isArray(value)) return value.map(canonicalize);
  if (value && typeof value === "object") {
    const out = {};
    for (const key of Object.keys(value).sort()) {
      out[key] = canonicalize(value[key]);
    }
    return out;
  }
  return value;
}

export function computeSpecHash(spec) {
  return createHash("sha256")
    .update(JSON.stringify(canonicalize(spec)))
    .digest("hex");
}

/**
 * Loads and validates an OpenAPI 3.x JSON document.
 */
export function loadAndValidateOpenApiSpec(specPath) {
  const errors = [];
  if (!existsSync(specPath)) {
    return {
      ok: false,
      spec: null,
      errors: [`OpenAPI source file not found: ${specPath}`],
    };
  }

  let spec;
  try {
    spec = JSON.parse(readFileSync(specPath, "utf8"));
  } catch (err) {
    return {
      ok: false,
      spec: null,
      errors: [`OpenAPI source is not valid JSON (${specPath}): ${err.message}`],
    };
  }

  if (typeof spec?.openapi !== "string" || !spec.openapi.startsWith("3.")) {
    errors.push(
      `Unsupported or missing OpenAPI version (expected "3.x", got ${JSON.stringify(spec?.openapi)}).`,
    );
  }
  if (typeof spec?.info?.version !== "string" || !spec.info.version.trim()) {
    errors.push("OpenAPI spec is missing info.version.");
  }
  if (!spec?.paths || typeof spec.paths !== "object" || Object.keys(spec.paths).length === 0) {
    errors.push("OpenAPI spec must define a non-empty paths object.");
  }

  const definedSchemas = new Set(Object.keys(spec?.components?.schemas ?? {}));
  // Verify every schema $ref inside components.schemas resolves so generated
  // TypeScript types (`OpenApiSchemas["..."]`) cannot reference missing types.
  function checkSchemaRefs(node, pointer) {
    if (!node || typeof node !== "object") return;
    if (Array.isArray(node)) {
      node.forEach((item, idx) => checkSchemaRefs(item, `${pointer}[${idx}]`));
      return;
    }
    if (typeof node.$ref === "string" && node.$ref.startsWith("#/components/schemas/")) {
      const name = node.$ref.slice("#/components/schemas/".length);
      if (!definedSchemas.has(name)) {
        errors.push(`Unresolved schema $ref "${node.$ref}" at ${pointer}.`);
      }
    }
    for (const [k, v] of Object.entries(node)) {
      checkSchemaRefs(v, `${pointer}.${k}`);
    }
  }

  checkSchemaRefs(spec?.components?.schemas ?? {}, "$.components.schemas");

  // Validate operations and ensure unique operationIds
  const seenOperationIds = new Map();
  for (const [apiPath, pathItem] of Object.entries(spec?.paths ?? {})) {
    if (!pathItem || typeof pathItem !== "object") continue;
    for (const method of HTTP_METHODS) {
      const op = pathItem[method];
      if (!op || typeof op !== "object") continue;
      const opId =
        typeof op.operationId === "string" && op.operationId.trim()
          ? op.operationId.trim()
          : deriveOperationId(method, apiPath);
      if (seenOperationIds.has(opId)) {
        errors.push(
          `Duplicate operationId "${opId}" claimed by both ${seenOperationIds.get(opId)} and ${method.toUpperCase()} ${apiPath}.`,
        );
      } else {
        seenOperationIds.set(opId, `${method.toUpperCase()} ${apiPath}`);
      }
    }
  }

  return { ok: errors.length === 0, spec, errors };
}

function resolveParameter(param, spec) {
  if (!param || typeof param !== "object") return null;
  if (typeof param.$ref === "string" && param.$ref.startsWith("#/components/parameters/")) {
    const name = param.$ref.slice("#/components/parameters/".length);
    return spec?.components?.parameters?.[name] ?? null;
  }
  return param;
}

function extractRefSchemaName(schemaObj) {
  if (!schemaObj || typeof schemaObj !== "object") return null;
  if (typeof schemaObj.$ref === "string" && schemaObj.$ref.startsWith("#/components/schemas/")) {
    return schemaObj.$ref.slice("#/components/schemas/".length);
  }
  return null;
}

function resolveResponseObject(resp, spec) {
  if (!resp || typeof resp !== "object") return null;
  if (typeof resp.$ref === "string" && resp.$ref.startsWith("#/components/responses/")) {
    const name = resp.$ref.slice("#/components/responses/".length);
    return spec?.components?.responses?.[name] ?? null;
  }
  return resp;
}

/**
 * Extracts normalized, deterministically sorted operation descriptors from an OpenAPI spec.
 */
export function extractOperations(spec) {
  const operations = [];

  for (const apiPath of Object.keys(spec.paths ?? {}).sort()) {
    const pathItem = spec.paths[apiPath];
    if (!pathItem || typeof pathItem !== "object") continue;
    const sharedParams = Array.isArray(pathItem.parameters) ? pathItem.parameters : [];

    for (const method of HTTP_METHODS) {
      const op = pathItem[method];
      if (!op || typeof op !== "object") continue;

      const operationId =
        typeof op.operationId === "string" && op.operationId.trim()
          ? op.operationId.trim()
          : deriveOperationId(method, apiPath);

      const allParams = [
        ...sharedParams,
        ...(Array.isArray(op.parameters) ? op.parameters : []),
      ]
        .map((p) => resolveParameter(p, spec))
        .filter(Boolean);

      const pathParamSet = new Set();
      for (const m of apiPath.matchAll(/\{([^}]+)\}/g)) {
        pathParamSet.add(m[1]);
      }
      const queryParamSet = new Set();
      for (const p of allParams) {
        if (p.in === "path" && typeof p.name === "string") pathParamSet.add(p.name);
        if (p.in === "query" && typeof p.name === "string") queryParamSet.add(p.name);
      }

      const securityList = Array.isArray(op.security)
        ? op.security
        : Array.isArray(spec.security)
          ? spec.security
          : [];
      const requiresBearerAuth = securityList.some(
        (entry) => entry && typeof entry === "object" && "bearerAuth" in entry,
      );
      const requiresAdminAuth = securityList.some(
        (entry) => entry && typeof entry === "object" && "adminAuth" in entry,
      );

      const reqJsonSchema = op.requestBody?.content?.["application/json"]?.schema;
      const requestSchema = extractRefSchemaName(reqJsonSchema);

      const responseSchemas = {};
      for (const statusCode of Object.keys(op.responses ?? {}).sort()) {
        const resolved = resolveResponseObject(op.responses[statusCode], spec);
        const schema = resolved?.content?.["application/json"]?.schema;
        responseSchemas[statusCode] = extractRefSchemaName(schema);
      }

      operations.push({
        operationId,
        method: method.toUpperCase(),
        path: apiPath,
        pathParams: [...pathParamSet].sort(),
        queryParams: [...queryParamSet].sort(),
        requiresBearerAuth,
        requiresAdminAuth,
        requestSchema,
        responseSchemas,
      });
    }
  }

  operations.sort((a, b) => a.operationId.localeCompare(b.operationId));
  return operations;
}

function formatPropKey(key) {
  return JS_IDENT_RE.test(key) ? key : JSON.stringify(key);
}

/**
 * Converts an OpenAPI 3.0 schema object into a strict, ESLint-clean TypeScript
 * type expression (never emits `any`).
 */
export function schemaToTsType(schema, indent = "  ") {
  if (!schema || typeof schema !== "object") return "unknown";

  let baseType;

  if (typeof schema.$ref === "string" && schema.$ref.startsWith("#/components/schemas/")) {
    const refName = schema.$ref.slice("#/components/schemas/".length);
    baseType = `OpenApiSchemas[${JSON.stringify(refName)}]`;
  } else if (Array.isArray(schema.oneOf) && schema.oneOf.length > 0) {
    baseType = schema.oneOf.map((s) => `(${schemaToTsType(s, indent)})`).join(" | ");
  } else if (Array.isArray(schema.anyOf) && schema.anyOf.length > 0) {
    baseType = schema.anyOf.map((s) => `(${schemaToTsType(s, indent)})`).join(" | ");
  } else if (Array.isArray(schema.allOf) && schema.allOf.length > 0) {
    baseType = schema.allOf.map((s) => `(${schemaToTsType(s, indent)})`).join(" & ");
  } else if (Array.isArray(schema.enum) && schema.enum.length > 0) {
    baseType = schema.enum.map((v) => JSON.stringify(v)).join(" | ");
  } else if (schema.type === "string") {
    baseType = "string";
  } else if (schema.type === "integer" || schema.type === "number") {
    baseType = "number";
  } else if (schema.type === "boolean") {
    baseType = "boolean";
  } else if (schema.type === "array") {
    const itemType = schemaToTsType(schema.items, indent);
    baseType = `Array<${itemType}>`;
  } else if (schema.type === "object" || schema.properties || schema.additionalProperties) {
    const props = schema.properties && typeof schema.properties === "object"
      ? schema.properties
      : null;
    const propKeys = props ? Object.keys(props).sort() : [];
    const requiredSet = new Set(Array.isArray(schema.required) ? schema.required : []);

    if (propKeys.length === 0) {
      if (schema.additionalProperties && typeof schema.additionalProperties === "object") {
        const valType = schemaToTsType(schema.additionalProperties, indent);
        baseType = `Record<string, ${valType}>`;
      } else {
        baseType = "Record<string, unknown>";
      }
    } else {
      const nextIndent = `${indent}  `;
      const lines = propKeys.map((key) => {
        const optional = requiredSet.has(key) ? "" : "?";
        const propType = schemaToTsType(props[key], nextIndent);
        return `${nextIndent}${formatPropKey(key)}${optional}: ${propType};`;
      });
      if (
        schema.additionalProperties === true ||
        (schema.additionalProperties && typeof schema.additionalProperties === "object")
      ) {
        // Use `unknown` for the index signature alongside explicit properties so
        // strict TypeScript never hits TS2411 property-vs-index incompatibilities.
        lines.push(`${nextIndent}[key: string]: unknown;`);
      }
      baseType = `{\n${lines.join("\n")}\n${indent}}`;
    }
  } else {
    baseType = "unknown";
  }

  if (schema.nullable === true && baseType !== "null") {
    return `${baseType} | null`;
  }
  return baseType;
}

/**
 * Generates the deterministic TypeScript API client contract module from an
 * OpenAPI 3.x specification.
 */
export function renderGeneratedApiClient(spec, options = {}) {
  const sourceLabel = options.sourceLabel ?? DEFAULT_SPEC_REL;
  const specHash = computeSpecHash(spec);
  const specVersion = String(spec.info?.version ?? "0.0.0");
  const operations = extractOperations(spec);
  const schemas = spec.components?.schemas ?? {};
  const schemaNames = Object.keys(schemas).sort();

  const lines = [
    "// GENERATED FILE - DO NOT EDIT.",
    "//",
    `// Source: ${sourceLabel}`,
    "// Regenerate: node scripts/codegen-api-clients.mjs",
    "",
    `export const OPENAPI_SOURCE_PATH = ${JSON.stringify(sourceLabel)} as const;`,
    `export const OPENAPI_SPEC_VERSION = ${JSON.stringify(specVersion)} as const;`,
    `export const OPENAPI_SPEC_SHA256 = ${JSON.stringify(specHash)} as const;`,
    "",
    'export type OpenApiHttpMethod = "GET" | "POST" | "PUT" | "PATCH" | "DELETE" | "HEAD" | "OPTIONS";',
    "",
    "export interface OpenApiOperationMeta {",
    "  readonly operationId: string;",
    "  readonly method: OpenApiHttpMethod;",
    "  readonly path: string;",
    "  readonly pathParams: readonly string[];",
    "  readonly queryParams: readonly string[];",
    "  readonly requiresBearerAuth: boolean;",
    "  readonly requiresAdminAuth: boolean;",
    "  readonly requestSchema: string | null;",
    "  readonly responseSchemas: Readonly<Record<string, string | null>>;",
    "}",
    "",
    "export interface OpenApiSchemas {",
  ];

  for (const name of schemaNames) {
    const tsType = schemaToTsType(schemas[name], "  ");
    lines.push(`  ${formatPropKey(name)}: ${tsType};`);
  }

  lines.push("}");
  lines.push("");
  lines.push("export type OpenApiSchemaName = keyof OpenApiSchemas;");
  lines.push("");
  lines.push("export const OPENAPI_OPERATIONS = {");

  for (const op of operations) {
    lines.push(`  ${JSON.stringify(op.operationId)}: {`);
    lines.push(`    operationId: ${JSON.stringify(op.operationId)},`);
    lines.push(`    method: ${JSON.stringify(op.method)},`);
    lines.push(`    path: ${JSON.stringify(op.path)},`);
    lines.push(`    pathParams: ${JSON.stringify(op.pathParams)},`);
    lines.push(`    queryParams: ${JSON.stringify(op.queryParams)},`);
    lines.push(`    requiresBearerAuth: ${op.requiresBearerAuth},`);
    lines.push(`    requiresAdminAuth: ${op.requiresAdminAuth},`);
    lines.push(`    requestSchema: ${JSON.stringify(op.requestSchema)},`);
    lines.push(`    responseSchemas: ${JSON.stringify(op.responseSchemas)},`);
    lines.push("  },");
  }

  lines.push("} as const satisfies Readonly<Record<string, OpenApiOperationMeta>>;");
  lines.push("");
  lines.push("export type OpenApiOperationId = keyof typeof OPENAPI_OPERATIONS;");
  lines.push("");
  lines.push("/**");
  lines.push(" * Resolves a typed OpenAPI operation path template with URI-encoded path params.");
  lines.push(" */");
  lines.push("export function buildOpenApiPath(");
  lines.push("  operationId: OpenApiOperationId,");
  lines.push("  params?: Readonly<Record<string, string | number>>");
  lines.push("): string {");
  lines.push("  const meta = OPENAPI_OPERATIONS[operationId];");
  lines.push("  return meta.path.replace(/\\{([^}]+)\\}/g, (segment: string) => {");
  lines.push("    const paramName = segment.slice(1, -1);");
  lines.push("    const raw = params?.[paramName];");
  lines.push("    if (raw === undefined || raw === null || String(raw).length === 0) {");
  lines.push(
    '      throw new Error(`Missing required path parameter "${paramName}" for OpenAPI operation "${operationId}"`);',
  );
  lines.push("    }");
  lines.push("    return encodeURIComponent(String(raw));");
  lines.push("  });");
  lines.push("}");
  lines.push("");

  return lines.join("\n");
}

function summarizeDrift(expectedContent, actualContent) {
  const expectedLines = expectedContent.split("\n");
  const actualLines = actualContent.split("\n");
  const maxLines = Math.max(expectedLines.length, actualLines.length);

  let firstDiffLine = -1;
  for (let i = 0; i < maxLines; i++) {
    if (expectedLines[i] !== actualLines[i]) {
      firstDiffLine = i + 1;
      break;
    }
  }

  const extractOpIds = (text) => {
    const ids = new Set();
    for (const m of text.matchAll(/operationId:\s*"([^"]+)"/g)) {
      ids.add(m[1]);
    }
    return ids;
  };

  const expectedOps = extractOpIds(expectedContent);
  const actualOps = extractOpIds(actualContent);
  const missingOps = [...expectedOps].filter((id) => !actualOps.has(id)).sort();
  const extraOps = [...actualOps].filter((id) => !expectedOps.has(id)).sort();

  const expectedHash = expectedContent.match(/OPENAPI_SPEC_SHA256 = "([^"]+)"/)?.[1] ?? null;
  const actualHash = actualContent.match(/OPENAPI_SPEC_SHA256 = "([^"]+)"/)?.[1] ?? null;

  return {
    firstDiffLine,
    expectedLine: firstDiffLine > 0 ? (expectedLines[firstDiffLine - 1] ?? "<EOF>") : null,
    actualLine: firstDiffLine > 0 ? (actualLines[firstDiffLine - 1] ?? "<EOF>") : null,
    expectedHash,
    actualHash,
    missingOps,
    extraOps,
  };
}

/**
 * Generates or verifies generated API clients against the OpenAPI source.
 */
export function syncOrCheckApiClients(options = {}) {
  const root = options.root ? resolve(options.root) : DEFAULT_ROOT;
  const specPath = options.specPath
    ? resolve(options.specPath)
    : join(root, DEFAULT_SPEC_REL);
  const targetPaths = (options.targets ?? DEFAULT_CLIENT_TARGETS).map((p) =>
    resolve(root, p),
  );
  const checkOnly = options.checkOnly === true;

  const loaded = loadAndValidateOpenApiSpec(specPath);
  if (!loaded.ok) {
    return {
      ok: false,
      checkOnly,
      specPath,
      targets: targetPaths,
      operationCount: 0,
      schemaCount: 0,
      diagnostics: loaded.errors.map((message) => ({
        file: relative(root, specPath) || specPath,
        message,
        remediation:
          "Fix the OpenAPI specification error and re-run `node scripts/codegen-api-clients.mjs`.",
      })),
    };
  }

  const sourceLabel = relative(root, specPath).replace(/\\/g, "/");
  const expected = renderGeneratedApiClient(loaded.spec, { sourceLabel });
  const operations = extractOperations(loaded.spec);
  const schemaCount = Object.keys(loaded.spec.components?.schemas ?? {}).length;
  const diagnostics = [];

  for (const targetPath of targetPaths) {
    const relTarget = relative(root, targetPath).replace(/\\/g, "/");

    if (!checkOnly) {
      mkdirSync(dirname(targetPath), { recursive: true });
      writeFileSync(targetPath, expected, "utf8");
      continue;
    }

    if (!existsSync(targetPath)) {
      diagnostics.push({
        file: relTarget,
        message: `Generated API client is missing: ${relTarget}`,
        remediation: "Run `node scripts/codegen-api-clients.mjs` and commit the generated files.",
      });
      continue;
    }

    const actual = readFileSync(targetPath, "utf8");
    if (actual !== expected) {
      const diff = summarizeDrift(expected, actual);
      const parts = [
        `Generated API client "${relTarget}" is out of sync with "${sourceLabel}" (first diff at line ${diff.firstDiffLine}).`,
      ];
      if (diff.expectedHash && diff.actualHash && diff.expectedHash !== diff.actualHash) {
        parts.push(
          `Spec SHA-256 mismatch: expected ${diff.expectedHash.slice(0, 12)}, got ${diff.actualHash.slice(0, 12)}.`,
        );
      }
      if (diff.missingOps.length > 0) {
        parts.push(`Missing operations in client: ${diff.missingOps.slice(0, 10).join(", ")}.`);
      }
      if (diff.extraOps.length > 0) {
        parts.push(`Stale/extra operations in client: ${diff.extraOps.slice(0, 10).join(", ")}.`);
      }
      diagnostics.push({
        file: relTarget,
        message: parts.join(" "),
        remediation: "Run `node scripts/codegen-api-clients.mjs` and commit the updated generated API client.",
        diff,
      });
    }
  }

  return {
    ok: diagnostics.length === 0,
    checkOnly,
    specPath,
    targets: targetPaths,
    operationCount: operations.length,
    schemaCount,
    diagnostics,
  };
}

function parseCliArgs(argv) {
  const args = {
    root: DEFAULT_ROOT,
    specPath: null,
    targets: null,
    checkOnly: false,
    json: false,
  };

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--check") {
      args.checkOnly = true;
    } else if (arg === "--root") {
      args.root = resolve(argv[++i] ?? ".");
    } else if (arg === "--spec") {
      args.specPath = resolve(argv[++i] ?? "");
    } else if (arg === "--targets") {
      args.targets = (argv[++i] ?? "")
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);
    } else if (arg === "--json") {
      args.json = true;
    } else if (arg === "-h" || arg === "--help") {
      console.log(
        "Usage: node scripts/codegen-api-clients.mjs [--check] [--root <dir>] [--spec <path>] [--targets <a,b>] [--json]",
      );
      process.exit(0);
    } else {
      console.error(`[openapi-client-codegen] Unknown argument: ${arg}`);
      process.exit(2);
    }
  }
  return args;
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href
) {
  const args = parseCliArgs(process.argv.slice(2));
  const result = syncOrCheckApiClients({
    root: args.root,
    specPath: args.specPath ?? undefined,
    targets: args.targets ?? undefined,
    checkOnly: args.checkOnly,
  });

  if (args.json) {
    console.log(JSON.stringify(result, null, 2));
    process.exit(result.ok ? 0 : 1);
  }

  if (!result.ok) {
    console.error(
      `[openapi-client-drift] FAILED — ${result.diagnostics.length} issue(s) detected:`,
    );
    for (const d of result.diagnostics) {
      console.error(`  - ${d.file}: ${d.message}`);
      console.error(`    Fix: ${d.remediation}`);
    }
    process.exit(1);
  }

  if (result.checkOnly) {
    console.log(
      `[openapi-client-drift] OK — ${result.targets.length} generated API client(s) match OpenAPI source (${result.operationCount} operations, ${result.schemaCount} schemas).`,
    );
  } else {
    console.log(
      `[openapi-client-codegen] Wrote ${result.targets.length} generated API client(s) (${result.operationCount} operations, ${result.schemaCount} schemas).`,
    );
  }
}
