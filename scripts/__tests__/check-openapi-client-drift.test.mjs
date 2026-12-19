/**
 * Deterministic tests for scripts/codegen-api-clients.mjs and
 * scripts/check-openapi-client-drift.mjs (Issue #830).
 *
 * Proves both passing (generated frontend and mobile API clients in sync with
 * the OpenAPI source) and failing (missing client, hand-edited client, OpenAPI
 * endpoint/schema drift, duplicate operationId, unresolved schema $ref) cases
 * without external codegen binaries or production credentials.
 *
 * Run: pnpm test:scripts
 */

import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { execFileSync } from "node:child_process";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  DEFAULT_CLIENT_TARGETS,
  DEFAULT_SPEC_REL,
  loadAndValidateOpenApiSpec,
  renderGeneratedApiClient,
  syncOrCheckApiClients,
} from "../codegen-api-clients.mjs";

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = resolve(__dirname, "..", "..");
const CHECK_SCRIPT = join(__dirname, "..", "check-openapi-client-drift.mjs");
const TEMP_DIRS = [];

function makeFixtureRepo(specObject) {
  const dir = join(
    tmpdir(),
    `openapi-client-drift-test-${Date.now()}-${Math.random().toString(36).slice(2)}`,
  );
  mkdirSync(dir, { recursive: true });
  TEMP_DIRS.push(dir);

  const specPath = join(dir, DEFAULT_SPEC_REL);
  mkdirSync(dirname(specPath), { recursive: true });
  writeFileSync(specPath, JSON.stringify(specObject, null, 2), "utf8");
  return { dir, specPath };
}

function minimalOpenApiSpec() {
  return {
    openapi: "3.0.0",
    info: { title: "Fixture API", version: "1.0.0" },
    paths: {
      "/trades": {
        get: {
          operationId: "get.trades",
          security: [{ bearerAuth: [] }],
          parameters: [{ name: "status", in: "query", schema: { type: "string" } }],
          responses: {
            "200": {
              description: "OK",
              content: {
                "application/json": {
                  schema: { $ref: "#/components/schemas/TradeList" },
                },
              },
            },
          },
        },
      },
      "/trades/{id}": {
        get: {
          operationId: "get.trades.id",
          security: [{ bearerAuth: [] }],
          parameters: [{ name: "id", in: "path", required: true, schema: { type: "string" } }],
          responses: {
            "200": {
              description: "OK",
              content: {
                "application/json": {
                  schema: { $ref: "#/components/schemas/TradeItem" },
                },
              },
            },
          },
        },
      },
    },
    components: {
      schemas: {
        TradeItem: {
          type: "object",
          required: ["tradeId", "status"],
          properties: {
            tradeId: { type: "string" },
            status: { type: "string", enum: ["CREATED", "FUNDED", "COMPLETED"] },
            note: { type: "string", nullable: true },
          },
        },
        TradeList: {
          type: "object",
          required: ["items"],
          properties: {
            items: {
              type: "array",
              items: { $ref: "#/components/schemas/TradeItem" },
            },
          },
        },
      },
    },
  };
}

function runCheckCli(args = []) {
  try {
    const stdout = execFileSync(process.execPath, [CHECK_SCRIPT, ...args], {
      cwd: ROOT_DIR,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    });
    return { code: 0, stdout, stderr: "" };
  } catch (err) {
    return {
      code: err.status ?? -1,
      stdout: err.stdout ?? "",
      stderr: err.stderr ?? "",
    };
  }
}

afterAll(() => {
  for (const dir of TEMP_DIRS) {
    if (existsSync(dir)) rmSync(dir, { recursive: true, force: true });
  }
});

describe("scripts/check-openapi-client-drift.mjs & codegen-api-clients.mjs (#830)", () => {
  describe("passing cases", () => {
    it("verifies the live repository generated frontend & mobile API clients match backend/src/docs/openapi.json", () => {
      const cli = runCheckCli();
      expect(cli.code).toBe(0);
      expect(cli.stdout).toContain("[openapi-client-drift] OK");
      expect(cli.stdout).toContain("2 generated API client(s)");

      for (const relTarget of DEFAULT_CLIENT_TARGETS) {
        expect(existsSync(join(ROOT_DIR, relTarget))).toBe(true);
      }
    });

    it("generates byte-identical output across repeated runs and passes --check on a fixture repo", () => {
      const spec = minimalOpenApiSpec();
      const first = renderGeneratedApiClient(spec);
      const second = renderGeneratedApiClient(spec);
      expect(first).toBe(second);
      expect(first).not.toContain(": any");

      const { dir } = makeFixtureRepo(spec);
      const writeRes = syncOrCheckApiClients({ root: dir, checkOnly: false });
      expect(writeRes.ok).toBe(true);
      expect(writeRes.operationCount).toBe(2);
      expect(writeRes.schemaCount).toBe(2);

      const checkRes = syncOrCheckApiClients({ root: dir, checkOnly: true });
      expect(checkRes.ok).toBe(true);
      expect(checkRes.diagnostics).toEqual([]);

      const cli = runCheckCli(["--root", dir]);
      expect(cli.code).toBe(0);
    });
  });

  describe("failing cases with actionable diagnostics", () => {
    it("fails when a generated client file is missing", () => {
      const { dir } = makeFixtureRepo(minimalOpenApiSpec());
      const res = syncOrCheckApiClients({ root: dir, checkOnly: true });

      expect(res.ok).toBe(false);
      expect(res.diagnostics.length).toBe(2);
      expect(res.diagnostics[0].message).toContain("missing");
      expect(res.diagnostics[0].remediation).toContain("node scripts/codegen-api-clients.mjs");

      const cli = runCheckCli(["--root", dir]);
      expect(cli.code).toBe(1);
      expect(cli.stderr).toContain("[openapi-client-drift] FAILED");
    });

    it("fails when the OpenAPI source adds an endpoint without regenerating API clients", () => {
      const spec = minimalOpenApiSpec();
      const { dir, specPath } = makeFixtureRepo(spec);

      // First generate in sync
      expect(syncOrCheckApiClients({ root: dir, checkOnly: false }).ok).toBe(true);

      // Now add a new operation to the OpenAPI source without regenerating clients
      spec.paths["/trades/{id}/release"] = {
        post: {
          operationId: "post.trades.id.release",
          security: [{ bearerAuth: [] }],
          responses: { "200": { description: "OK" } },
        },
      };
      writeFileSync(specPath, JSON.stringify(spec, null, 2), "utf8");

      const res = syncOrCheckApiClients({ root: dir, checkOnly: true });
      expect(res.ok).toBe(false);
      expect(res.diagnostics.length).toBe(2);
      expect(res.diagnostics[0].message).toContain("post.trades.id.release");
      expect(res.diagnostics[0].message).toContain("Spec SHA-256 mismatch");

      const cli = runCheckCli(["--root", dir]);
      expect(cli.code).toBe(1);
      expect(cli.stderr).toContain("post.trades.id.release");
    });

    it("fails when a generated client file is hand-edited directly", () => {
      const { dir } = makeFixtureRepo(minimalOpenApiSpec());
      expect(syncOrCheckApiClients({ root: dir, checkOnly: false }).ok).toBe(true);

      const frontendClient = join(dir, DEFAULT_CLIENT_TARGETS[0]);
      const original = readFileSync(frontendClient, "utf8");
      writeFileSync(frontendClient, `${original}\n// hand edit\n`, "utf8");

      const res = syncOrCheckApiClients({ root: dir, checkOnly: true });
      expect(res.ok).toBe(false);
      expect(res.diagnostics.length).toBe(1);
      expect(res.diagnostics[0].file).toBe(DEFAULT_CLIENT_TARGETS[0]);
      expect(res.diagnostics[0].message).toContain("out of sync");
    });

    it("fails when the OpenAPI source contains an unresolved schema $ref or duplicate operationId", () => {
      const brokenSpec = minimalOpenApiSpec();
      brokenSpec.components.schemas.TradeList.properties.items.items.$ref =
        "#/components/schemas/DoesNotExist";
      brokenSpec.paths["/trades/{id}"].get.operationId = "get.trades";

      const { specPath } = makeFixtureRepo(brokenSpec);
      const loaded = loadAndValidateOpenApiSpec(specPath);

      expect(loaded.ok).toBe(false);
      expect(loaded.errors.some((e) => e.includes("DoesNotExist"))).toBe(true);
      expect(loaded.errors.some((e) => e.includes("Duplicate operationId"))).toBe(true);
    });
  });
});
