import { evaluateFrontendBundleSize, sumBundleBytes } from "../check-frontend-bundle-size.mjs";

describe("check-frontend-bundle-size", () => {
  it("passes within budget", () => {
    const r = evaluateFrontendBundleSize({ totalBytes: 100, budgetBytes: 200 });
    expect(r.compliant).toBe(true);
  });
  it("fails when exceeding", () => {
    const r = evaluateFrontendBundleSize({ totalBytes: 300, budgetBytes: 200 });
    expect(r.compliant).toBe(false);
  });
  it("sums js/css entries", () => {
    const total = sumBundleBytes([
      { isFile: true, name: "a.js", size: 10 },
      { isFile: true, name: "b.css", size: 20 },
      { isFile: true, name: "c.txt", size: 999 },
    ]);
    expect(total).toBe(30);
  });
});
