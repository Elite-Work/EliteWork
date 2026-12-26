import { evaluateWasmSizeBudget } from "../check-wasm-size-budget.mjs";

describe("check-wasm-size-budget", () => {
  it("passes within budget", () => {
    const r = evaluateWasmSizeBudget({ sizeBytes: 100, budgetBytes: 200, baselineBytes: null });
    expect(r.compliant).toBe(true);
  });
  it("fails when exceeding budget", () => {
    const r = evaluateWasmSizeBudget({ sizeBytes: 300, budgetBytes: 200, baselineBytes: null });
    expect(r.compliant).toBe(false);
  });
  it("fails on regression beyond percent", () => {
    const r = evaluateWasmSizeBudget({ sizeBytes: 120, budgetBytes: 1000, baselineBytes: 100, maxRegressionPercent: 5 });
    expect(r.compliant).toBe(false);
  });
});
