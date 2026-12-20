/**
 * Issue #693 — docs/pilot-admin-least-privilege.md
 *
 * The page must list every admin endpoint the backend serves, so a new
 * privileged action cannot ship without its required role being documented.
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const read = (relativePath) => readFileSync(resolve(root, relativePath), "utf8");

const ENDPOINT = /router\.(get|post|put|patch|delete)\(\s*["'`]((?:\/api)?\/admin[^"'`]*)["'`]/g;

/** "METHOD /path" for each admin route registered in a router's source. */
function routesIn(source, prefix = "") {
  return [...source.matchAll(ENDPOINT)].map(
    ([, method, path]) => `${method.toUpperCase()} ${prefix}${path}`,
  );
}

/** Admin endpoints of every router that app.ts imports and mounts. */
function mountedAdminEndpoints(app) {
  const imports = [...app.matchAll(/import \{ (create\w+) \} from "\.\/(routes\/[\w.]+)";/g)];
  return imports.flatMap(([, factory, file]) => {
    const mount = app.match(new RegExp(`app\\.use\\((?:"([^"]*)",)?[^;]*\\b${factory}\\(`));
    return mount ? routesIn(read(`backend/src/${file}.ts`), mount[1] ?? "") : [];
  });
}

/** Admin endpoints in the first column of the page's tables. */
function documentedEndpoints(doc) {
  return [...doc.matchAll(/^\| `([A-Z]+ (?:\/api)?\/admin[^`]*)` \|/gm)].map(([, endpoint]) => endpoint);
}

describe("pilot administrator least-privilege page (issue #693)", () => {
  const doc = read("docs/pilot-admin-least-privilege.md");
  const mounted = mountedAdminEndpoints(read("backend/src/app.ts"));

  it("finds the mounted admin endpoints, including those mounted under a prefix", () => {
    expect(mounted).toContain("GET /api/admin/audit");
    expect(mounted).toContain("POST /api/admin/streams/:id/terminate");
    expect(mounted).toContain("POST /admin/outbox/replay");
  });

  it("documents every mounted admin endpoint", () => {
    const documented = documentedEndpoints(doc);
    expect(mounted.filter((endpoint) => !documented.includes(endpoint))).toEqual([]);
  });

  it("does not document endpoints that are not served", () => {
    expect(documentedEndpoints(doc).filter((endpoint) => !mounted.includes(endpoint))).toEqual([]);
  });

  it("detects an endpoint that is missing from the page", () => {
    const [added] = routesIn('router.post(\n  "/api/admin/new-action",\n  handler)');
    expect(added).toBe("POST /api/admin/new-action");
    expect(documentedEndpoints(doc)).not.toContain(added);
  });

  it.each([
    ["ADMIN_STELLAR_PUBKEYS", "backend/src/lib/accessControl.ts"],
    ["COOPERATIVE_ADMINS", "backend/src/lib/cooperativeAccess.ts"],
    ["COOPERATIVE_MEMBERS", "backend/src/lib/cooperativeAccess.ts"],
    ["ADMIN_ROUTES_ENABLED", "backend/src/middleware/adminFeatureGate.middleware.ts"],
  ])("documents %s, which the backend still uses", (name, source) => {
    expect(doc).toContain(name);
    expect(read(source)).toContain(name);
  });

  it("covers granting, removing, reviewing and diagnosing access", () => {
    for (const heading of [
      "Choosing a role",
      "Granting access",
      "Removing access",
      "Regular review",
      "Diagnosing a refused request",
    ]) {
      expect(doc).toContain(`## ${heading}`);
    }
  });
});
