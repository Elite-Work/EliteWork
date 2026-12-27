import { evaluateMigrationCompat } from "../check-migration-compat.mjs";

describe("check-migration-compat", () => {
  it("passes for valid ordered migrations", () => {
    const r = evaluateMigrationCompat({ migrationDirs: [
      { name: "20240101000000_init", hasSql: true },
      { name: "20240201000000_add", hasSql: true },
    ]});
    expect(r.compliant).toBe(true);
  });
  it("fails for missing sql", () => {
    const r = evaluateMigrationCompat({ migrationDirs: [
      { name: "20240101000000_init", hasSql: false },
    ]});
    expect(r.compliant).toBe(false);
  });
  it("fails for out of order", () => {
    const r = evaluateMigrationCompat({ migrationDirs: [
      { name: "20240201000000_b", hasSql: true },
      { name: "20240101000000_a", hasSql: true },
    ]});
    expect(r.compliant).toBe(false);
  });
});
