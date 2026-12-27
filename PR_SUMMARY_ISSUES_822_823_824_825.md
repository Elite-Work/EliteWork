# ci: deterministic CI checks — OpenAPI breaking changes, WASM size budget, migration compat, frontend bundle size

Closes #822
Closes #823
Closes #824
Closes #825

## Summary

Four CI checks, each scoped to a single reviewable PR and delivered together on one
branch. Each ships a deterministic Node script under `scripts/` with a focused
unit test under `scripts/__tests__/`, plus wiring in `.github/workflows/ci.yml`.

| Issue | Area | What shipped |
| --- | --- | --- |
| #822 | ci / backend | Detect breaking OpenAPI changes against the previously released specification |
| #825 | ci / contracts | Soroban WASM artifact-size regression budget |
| #823 | ci / backend | Validate backend Prisma migration compatibility |
| #824 | ci / frontend | Enforce a maximum production frontend bundle size |

---

## #822 — detect breaking OpenAPI changes

- New `scripts/check-openapi-breaking-changes.mjs` compares the current spec
  (`backend/src/docs/openapi.json`) against the released baseline
  (`backend/src/docs/openapi.released.json`) and fails on removed paths/methods,
  removed or newly-required parameters, removed response codes, removed request
  bodies, removed schemas/properties, and type changes. Supports `--current` /
  `--baseline` flags and env overrides.
- Baseline spec files committed: `openapi.released.json`, `openapi.previous.json`.
- Wired into the backend gate as "Detect breaking OpenAPI changes".
- Tests: `scripts/__tests__/check-openapi-breaking-changes.test.mjs`.

## #825 — Soroban WASM artifact-size regression budget

- New `scripts/check-wasm-size-budget.mjs` enforces a byte budget (default 512 KiB)
  and an optional baseline regression percentage (default 5%), with a budget file
  at `contracts/amana_escrow/wasm-size-budget.json`.
- Wired into the contracts gate as "Enforce WASM size budget" after the WASM build.
- Tests: `scripts/__tests__/check-wasm-size-budget.test.mjs`.

## #823 — backend migration compatibility

- New `scripts/check-migration-compat.mjs` validates that the Prisma migration
  directory is well-formed and chronologically ordered (timestamped dirs, unique
  non-decreasing timestamps, `migration.sql` present).
- Wired into the backend gate as "Validate migration compatibility".
- Tests: `scripts/__tests__/check-migration-compat.test.mjs`.

## #824 — maximum production frontend bundle size

- New `scripts/check-frontend-bundle-size.mjs` sums built client chunks under
  `frontend/.next/static/chunks` and fails when the total exceeds the budget
  (default 3 MiB). Complements the existing `pnpm analyze:budget`.
- Tests: `scripts/__tests__/check-frontend-bundle-size.test.mjs`.

## Validation

```
node --experimental-vm-modules node_modules/jest/bin/jest.js --config jest.scripts.config.mjs --testPathPatterns="openapi|wasm|frontend-bundle|migration"
# 4 suites, 12 tests passed
```
