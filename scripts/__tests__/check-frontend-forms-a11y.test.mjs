/**
 * Deterministic unit and CLI tests for scripts/check-frontend-forms-a11y.mjs
 * (Issue #827).
 *
 * Covers both passing cases (real repository + clean fixtures) and failing
 * cases (uncovered <form>, unlabelled form controls, missing axe assertions,
 * and disabled CI gating).
 */

import { execFileSync } from "node:child_process";
import {
  existsSync,
  mkdtempSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import {
  KEY_FRONTEND_FORMS,
  auditA11yTestFile,
  auditCiWorkflow,
  auditFormSourceA11y,
  evaluateFrontendFormsA11y,
} from "../check-frontend-forms-a11y.mjs";

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = join(__dirname, "..", "..");
const SCRIPT = join(ROOT_DIR, "scripts", "check-frontend-forms-a11y.mjs");

function makeFixtureRepo({
  formSource,
  testSource,
  extraFormFile = null,
  ciContent = null,
} = {}) {
  const dir = mkdtempSync(join(tmpdir(), "frontend-forms-a11y-"));
  const formPath = join(dir, "frontend", "src", "components", "DemoForm.tsx");
  const testPath = join(
    dir,
    "frontend",
    "src",
    "__tests__",
    "accessibility",
    "demoForm.axe.test.tsx",
  );
  mkdirSync(dirname(formPath), { recursive: true });
  mkdirSync(dirname(testPath), { recursive: true });

  writeFileSync(
    formPath,
    formSource ??
      `export function DemoForm() {
        return (
          <form>
            <label htmlFor="email">Email</label>
            <input id="email" type="email" />
            <input type="hidden" name="csrf" value="abc" />
          </form>
        );
      }\n`,
    "utf8",
  );

  writeFileSync(
    testPath,
    testSource ??
      `import { axe, toHaveNoViolations } from "jest-axe";
      import { DemoForm } from "@/components/DemoForm";
      expect.extend(toHaveNoViolations);
      it("passes axe", async () => {
        expect(await axe(document.body)).toHaveNoViolations();
      });\n`,
    "utf8",
  );

  if (extraFormFile) {
    const extraPath = join(dir, extraFormFile.path);
    mkdirSync(dirname(extraPath), { recursive: true });
    writeFileSync(extraPath, extraFormFile.content, "utf8");
  }

  if (ciContent !== null) {
    const ciPath = join(dir, ".github", "workflows", "ci.yml");
    mkdirSync(dirname(ciPath), { recursive: true });
    writeFileSync(ciPath, ciContent, "utf8");
  }

  const forms = [
    {
      id: "demo-form",
      name: "Demo Form",
      formFiles: ["frontend/src/components/DemoForm.tsx"],
      testFile: "frontend/src/__tests__/accessibility/demoForm.axe.test.tsx",
      requiredImportPattern: /DemoForm/,
    },
  ];

  return { dir, forms };
}

const VALID_CI_YML = `name: CI
jobs:
  frontend:
    name: Frontend Required Gate
    steps:
      - name: Verify key frontend forms a11y coverage
        run: node ../scripts/check-frontend-forms-a11y.mjs
      - name: A11y axe audit (blocking)
        run: pnpm test -- src/__tests__/accessibility --verbose
  backend:
    name: Backend Required Gate
    steps: []
`;

describe("check-frontend-forms-a11y.mjs (#827)", () => {
  it("passes on the current repository configuration and key forms", () => {
    const result = evaluateFrontendFormsA11y({ rootDir: ROOT_DIR });
    expect(result.ok).toBe(true);
    expect(result.diagnostics).toEqual([]);
    expect(result.formsChecked).toHaveLength(KEY_FRONTEND_FORMS.length);
    expect(result.uncoveredFormFiles).toEqual([]);
    for (const form of result.formsChecked) {
      expect(form.ok).toBe(true);
      expect(form.controlCount).toBeGreaterThan(0);
    }
  });

  describe("auditFormSourceA11y", () => {
    it("accepts controls labeled via htmlFor, FormField, wrapping label, or aria-label", () => {
      const source = `
        export function GoodForm() {
          const selectId = "network-select";
          return (
            <form>
              <label htmlFor="commodity">Commodity</label>
              <input id="commodity" type="text" />
              <label htmlFor={selectId}>Network</label>
              <select id={selectId}><option>testnet</option></select>
              <FormField label="Driver Phone" name="phone" required>
                <input type="tel" />
              </FormField>
              <label>Notes <textarea /></label>
              <input type="search" aria-label="Filter trades" />
              <input type="hidden" name="token" value="1" />
            </form>
          );
        }
      `;
      const result = auditFormSourceA11y("GoodForm.tsx", source);
      expect(result.controlCount).toBe(5);
      expect(result.violations).toEqual([]);
    });

    it("flags unlabelled inputs and mismatched htmlFor ids with line numbers", () => {
      const source = [
        "export function BadForm() {",
        "  return (",
        "    <form>",
        '      <label htmlFor="other-id">Amount</label>',
        '      <input id="amount" type="number" />',
        '      <textarea placeholder="Reason" />',
        "    </form>",
        "  );",
        "}",
      ].join("\n");

      const result = auditFormSourceA11y("BadForm.tsx", source);
      expect(result.controlCount).toBe(2);
      expect(result.violations).toHaveLength(2);
      expect(result.violations[0].line).toBe(5);
      expect(result.violations[0].message).toContain('id="amount"');
      expect(result.violations[1].line).toBe(6);
      expect(result.violations[1].message).toContain("<textarea>");
    });
  });

  describe("auditA11yTestFile", () => {
    it("flags tests missing jest-axe import, axe() call, or violation assertion", () => {
      const issues = auditA11yTestFile(
        "broken.test.tsx",
        `it("renders", () => { expect(true).toBe(true); });`,
        { name: "Demo Form", requiredImportPattern: /DemoForm/ },
      );
      expect(issues).toHaveLength(4);
      expect(issues.join("\n")).toContain("jest-axe");
      expect(issues.join("\n")).toContain("axe(...)");
      expect(issues.join("\n")).toContain("toHaveNoViolations");
      expect(issues.join("\n")).toContain("Demo Form");
    });
  });

  describe("auditCiWorkflow", () => {
    it("accepts a blocking frontend accessibility workflow", () => {
      expect(auditCiWorkflow(VALID_CI_YML)).toEqual([]);
    });

    it("rejects continue-on-error on accessibility audit steps", () => {
      const broken = VALID_CI_YML.replace(
        "run: pnpm test -- src/__tests__/accessibility --verbose",
        "continue-on-error: true\n        run: pnpm test -- src/__tests__/accessibility --verbose",
      );
      const issues = auditCiWorkflow(broken);
      expect(issues.length).toBeGreaterThan(0);
      expect(issues[0]).toContain("continue-on-error: true");
    });
  });

  describe("evaluateFrontendFormsA11y fixtures", () => {
    let fixture;

    afterEach(() => {
      if (fixture?.dir && existsSync(fixture.dir)) {
        rmSync(fixture.dir, { recursive: true, force: true });
      }
    });

    it("passes for a clean fixture repo with CI wiring", () => {
      fixture = makeFixtureRepo({ ciContent: VALID_CI_YML });
      const result = evaluateFrontendFormsA11y({
        rootDir: fixture.dir,
        forms: fixture.forms,
        checkCiWorkflow: true,
      });
      expect(result.ok).toBe(true);
      expect(result.summaryMarkdown).toContain("✅ Passed");
      expect(result.summaryMarkdown).toContain("Demo Form");
    });

    it("fails with actionable diagnostics when a new production <form> is uncovered", () => {
      fixture = makeFixtureRepo({
        ciContent: VALID_CI_YML,
        extraFormFile: {
          path: "frontend/src/components/NewUncheckedForm.tsx",
          content: `export function NewUncheckedForm() { return <form><input aria-label="x" /></form>; }`,
        },
      });
      const result = evaluateFrontendFormsA11y({
        rootDir: fixture.dir,
        forms: fixture.forms,
        checkCiWorkflow: true,
      });
      expect(result.ok).toBe(false);
      expect(result.uncoveredFormFiles).toEqual([
        "frontend/src/components/NewUncheckedForm.tsx",
      ]);
      expect(result.diagnostics.join("\n")).toContain("NewUncheckedForm.tsx");
    });
  });

  describe("CLI", () => {
    it("passes node --check (no syntax errors)", () => {
      expect(() => {
        execFileSync("node", ["--check", SCRIPT], { stdio: "pipe" });
      }).not.toThrow();
    });

    it("exits 0 on the repository and appends Markdown summary to GITHUB_STEP_SUMMARY", () => {
      const tmp = mkdtempSync(join(tmpdir(), "forms-a11y-cli-"));
      const summaryPath = join(tmp, "summary.md");
      const jsonPath = join(tmp, "report.json");
      try {
        const stdout = execFileSync(
          "node",
          [SCRIPT, "--json", jsonPath],
          {
            encoding: "utf8",
            env: { ...process.env, GITHUB_STEP_SUMMARY: summaryPath },
          },
        );
        expect(stdout).toContain("[frontend-forms-a11y] OK");
        expect(readFileSync(summaryPath, "utf8")).toContain(
          "### Frontend Key Forms Accessibility Verification",
        );
        const parsed = JSON.parse(readFileSync(jsonPath, "utf8"));
        expect(parsed.ok).toBe(true);
      } finally {
        rmSync(tmp, { recursive: true, force: true });
      }
    });

    it("exits 1 with diagnostics when run against a broken root", () => {
      const tmp = mkdtempSync(join(tmpdir(), "forms-a11y-fail-"));
      let status = 0;
      let stderr = "";
      try {
        execFileSync("node", [SCRIPT, "--root", tmp, "--no-step-summary"], {
          stdio: "pipe",
        });
      } catch (err) {
        status = err.status;
        stderr = err.stderr?.toString() ?? "";
      } finally {
        rmSync(tmp, { recursive: true, force: true });
      }
      expect(status).toBe(1);
      expect(stderr).toContain("[frontend-forms-a11y] FAILED");
      expect(stderr).toContain("Registered key form file is missing");
    });
  });
});
