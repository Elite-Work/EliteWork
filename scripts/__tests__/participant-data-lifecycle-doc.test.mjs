/**
 * Deterministic verification tests for docs/participant-data-lifecycle.md
 * (Issue #834).
 *
 * Ensures the guide stays aligned with backend/src/routes/privacy.routes.ts,
 * backend/src/services/privacy.service.ts, and all referenced repository links.
 *
 * Run: pnpm test:scripts
 */

import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = resolve(__dirname, "..", "..");
const DOC_REL = "docs/participant-data-lifecycle.md";
const DOC_PATH = resolve(ROOT_DIR, DOC_REL);
const DOC_DIR = dirname(DOC_PATH);

const read = (rel) => readFileSync(resolve(ROOT_DIR, rel), "utf8");

describe("docs/participant-data-lifecycle.md (#834)", () => {
  const doc = read(DOC_REL);

  it("documents every privacy route implemented in backend/src/routes/privacy.routes.ts", () => {
    const routesSource = read("backend/src/routes/privacy.routes.ts");
    const routePattern = /router\.(get|post|put|patch|delete)\(\s*["'`]([^"'`]+)["'`]/g;
    const routes = [...routesSource.matchAll(routePattern)].map(
      ([, method, path]) => `${method.toUpperCase()} /api/v1${path}`,
    );

    expect(routes.length).toBeGreaterThanOrEqual(4);
    for (const route of routes) {
      expect(doc).toContain(route);
    }
  });

  it("documents every relation included by exportUserData in privacy.service.ts", () => {
    const serviceSource = read("backend/src/services/privacy.service.ts");
    const includeStart = serviceSource.indexOf("include: {");
    const includeEnd = serviceSource.indexOf("});", includeStart);
    expect(includeStart).toBeGreaterThan(-1);
    expect(includeEnd).toBeGreaterThan(includeStart);

    const includeBlock = serviceSource.slice(includeStart, includeEnd);
    const relations = [...includeBlock.matchAll(/^\s{6}(\w+):/gm)].map((m) => m[1]);
    expect(relations.length).toBeGreaterThanOrEqual(10);

    for (const rel of relations) {
      expect(doc).toContain(rel);
    }
  });

  it("covers prerequisites, standard export/deletion paths, on-chain permanence, and failure/recovery cases", () => {
    for (const heading of [
      "## 1. Prerequisites",
      "## 3. Standard Path: Exporting Participant Data",
      "## 4. Standard Path: Deleting Participant Data (Off-Chain Erasure)",
      "## 5. Data Boundary: Deleted vs. Retained Off-Chain vs. On-Chain Permanence",
      "## 6. Important Failure and Recovery Cases",
    ]) {
      expect(doc).toContain(heading);
    }
  });

  it("resolves every relative markdown link in docs/participant-data-lifecycle.md to an existing file", () => {
    const linkPattern = /\[[^\]]+\]\(([^)#\s]+)(?:#[^)]+)?\)/g;
    const targets = [...doc.matchAll(linkPattern)]
      .map((m) => m[1])
      .filter((href) => !href.startsWith("http://") && !href.startsWith("https://"));

    expect(targets.length).toBeGreaterThan(0);
    for (const target of targets) {
      const resolved = resolve(DOC_DIR, target);
      expect(existsSync(resolved)).toBe(true);
    }
  });

  it("is cross-linked from README.md, pii-encryption.md, backup-retention-policy.md, and api/overview.md", () => {
    expect(read("README.md")).toContain("./docs/participant-data-lifecycle.md");
    expect(read("docs/pii-encryption.md")).toContain("./participant-data-lifecycle.md");
    expect(read("docs/backup-retention-policy.md")).toContain("./participant-data-lifecycle.md");
    expect(read("docs/api/overview.md")).toContain("../participant-data-lifecycle.md");
  });
});
