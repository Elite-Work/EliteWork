import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { detectBreakingOpenApiChanges } from "../check-openapi-breaking-changes.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));

describe("check-openapi-breaking-changes", () => {
  it("returns no breaking changes for identical specs", () => {
    const spec = { paths: { "/x": { get: { responses: { "200": {} } } } }, components: { schemas: { Foo: { type: "object", properties: { a: { type: "string" } } } } } };
    const result = detectBreakingOpenApiChanges(spec, spec);
    expect(result.count).toBe(0);
  });

  it("detects removed path", () => {
    const base = { paths: { "/x": { get: { responses: { "200": {} } } } } };
    const curr = { paths: {} };
    const result = detectBreakingOpenApiChanges(base, curr);
    expect(result.count).toBeGreaterThan(0);
    expect(result.breaking.join(" ")).toContain("Removed path");
  });

  it("detects removed schema property", () => {
    const base = { paths: {}, components: { schemas: { Foo: { type: "object", properties: { a: { type: "string" }, b: { type: "number" } } } } } };
    const curr = { paths: {}, components: { schemas: { Foo: { type: "object", properties: { a: { type: "string" } } } } } };
    const result = detectBreakingOpenApiChanges(base, curr);
    expect(result.count).toBeGreaterThan(0);
    expect(result.breaking.join(" ")).toContain("Removed property");
  });
});
