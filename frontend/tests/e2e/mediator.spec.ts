import { expect, test, type Page } from "@playwright/test";

const MEDIATOR_ADDRESS = "GEXAMPLEMEDIATORPUBLICKEY1";
const NON_MEDIATOR_ADDRESS =
  "GA4T33YK6H6D5E7ZQY5W3J2L7F8K9B0N1M2P3Q4R5S6T7U8V9W0X1Y2Z3";
const BUYER_ADDRESS =
  "GDNM7WSJ7VIUVK2TSZ2OQES5XR2663TZEIBFXRDT56B5IRLHERVWSXMU";
const SELLER_ADDRESS =
  "GB7TAYRUZGE6TVT7NHP5SMIZRNQA6PLM423EYISAOAP3MKYIQMVYP2JO";

function testJwt(walletAddress: string) {
  const payload = {
    exp: Math.floor(Date.now() / 1000) + 60 * 60,
    walletAddress,
  };
  return [
    Buffer.from(JSON.stringify({ alg: "none", typ: "JWT" })).toString(
      "base64url",
    ),
    Buffer.from(JSON.stringify(payload)).toString("base64url"),
    "e2e",
  ].join(".");
}

async function seedWallet(page: Page, address: string) {
  await page.addInitScript(
    ({ token, addr }) => {
      window.sessionStorage.setItem("amana_jwt", token);

      const freighter = {
        isConnected: async () => ({ isConnected: true }),
        isAllowed: async () => ({ isAllowed: true }),
        getAddress: async () => ({ address: addr }),
        requestAccess: async () => ({ address: addr }),
        signMessage: async () => ({ signedMessage: "signed-message" }),
        signTransaction: async (xdr: string) => ({
          signedTxXdr: `signed-${xdr}`,
        }),
      };

      Object.assign(window, { freighter, freighterApi: freighter });
    },
    { token: testJwt(address), addr: address },
  );
}

const SAMPLE_DISPUTES = [
  {
    id: 1,
    tradeId: "1001",
    initiator: BUYER_ADDRESS,
    reason: "Shipment arrived damaged.",
    status: "OPEN",
    createdAt: "2026-10-15T10:00:00.000Z",
    trade: {
      buyerAddress: BUYER_ADDRESS,
      sellerAddress: SELLER_ADDRESS,
      amountUsdc: "12500",
    },
  },
  {
    id: 2,
    tradeId: "1002",
    initiator: SELLER_ADDRESS,
    reason: "Buyer failed to confirm delivery within window.",
    status: "RESOLVED",
    createdAt: "2026-10-14T08:30:00.000Z",
    trade: {
      buyerAddress: BUYER_ADDRESS,
      sellerAddress: SELLER_ADDRESS,
      amountUsdc: "8400",
    },
  },
];

test.describe("Mediator Page E2E (#269)", () => {
  test("authorized mediator views disputes, filters by status, and opens dispute resolution panel", async ({
    page,
  }) => {
    await seedWallet(page, MEDIATOR_ADDRESS);

    await page.route("**/disputes**", async (route) => {
      const url = new URL(route.request().url());
      const status = url.searchParams.get("status");
      const items = status
        ? SAMPLE_DISPUTES.filter((d) => d.status === status)
        : SAMPLE_DISPUTES;

      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          items,
          pagination: {
            page: 1,
            limit: 10,
            total: items.length,
            totalPages: 1,
          },
        }),
      });
    });

    await page.route("**/trades/1001/evidence", async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          evidence: [
            {
              id: "ev-1",
              cid: "QmYwAPJzv5CZsnA625s3Xf2nemtYgPpHdWEz79ojWnPbdG",
              mimeType: "video/mp4",
              uploadedBy: BUYER_ADDRESS,
              createdAt: "2026-10-15T12:00:00.000Z",
            },
          ],
        }),
      });
    });

    await page.goto("/mediator/disputes");
    await page.waitForLoadState("networkidle");

    await expect(page.getByTestId("mediator-disputes-page")).toBeVisible();
    await expect(
      page.getByRole("heading", { name: "Mediator Disputes" }),
    ).toBeVisible();
    await expect(page.getByText("Trade 1001")).toBeVisible();
    await expect(page.getByText("Trade 1002")).toBeVisible();
    await expect(page.getByText("$12500 USDC")).toBeVisible();

    // Filter by Open status
    await page.getByRole("button", { name: "Open", exact: true }).click();
    await expect(page.getByText("Trade 1001")).toBeVisible();
    await expect(page.getByText("Trade 1002")).not.toBeVisible();

    // Navigate to dispute detail panel
    await page.getByRole("link", { name: /Trade 1001/i }).click();
    await page.waitForURL("**/mediator/disputes/1001");

    await expect(
      page.getByRole("heading", { name: "Mediator Panel" }),
    ).toBeVisible();
    await expect(page.getByText("Authorized Mediator")).toBeVisible();
    await expect(page.getByTestId("mediator-accept-button")).toBeEnabled();
    await expect(page.getByTestId("mediator-reject-button")).toBeEnabled();
    await expect(page.getByTestId("mediator-resolve-50-50")).toBeEnabled();

    // Open confirmation modal for 50/50 split and cancel
    await page.getByTestId("mediator-resolve-50-50").click();
    await expect(
      page.getByRole("dialog", { name: /confirm resolution/i }),
    ).toBeVisible();
    await expect(page.getByText("50/50 Equal Split")).toBeVisible();
    await expect(page.getByText("Seller Receives:")).toBeVisible();
    await expect(page.getByText("Buyer Receives:")).toBeVisible();

    await page.getByRole("button", { name: "Cancel resolution" }).click();
    await expect(
      page.getByRole("dialog", { name: /confirm resolution/i }),
    ).not.toBeVisible();
  });

  test("unauthorized wallet sees access restricted state on mediator disputes page", async ({
    page,
  }) => {
    await seedWallet(page, NON_MEDIATOR_ADDRESS);

    await page.goto("/mediator/disputes");
    await page.waitForLoadState("networkidle");

    await expect(page.getByTestId("mediator-disputes-page")).toBeVisible();
    await expect(
      page.getByRole("heading", { name: "Access Restricted" }),
    ).toBeVisible();
    await expect(
      page.getByText("This page is only accessible to authorized mediators."),
    ).toBeVisible();
  });

  test("renders empty state when no disputes match", async ({ page }) => {
    await seedWallet(page, MEDIATOR_ADDRESS);

    await page.route("**/disputes**", async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          items: [],
          pagination: { page: 1, limit: 10, total: 0, totalPages: 1 },
        }),
      });
    });

    await page.goto("/mediator/disputes");
    await page.waitForLoadState("networkidle");

    await expect(page.getByText("No disputes found")).toBeVisible();
  });

  test("shows error state when disputes API fails", async ({ page }) => {
    await seedWallet(page, MEDIATOR_ADDRESS);

    await page.route("**/disputes**", async (route) => {
      await route.fulfill({
        status: 500,
        contentType: "application/json",
        body: JSON.stringify({ error: "Internal server error" }),
      });
    });

    await page.goto("/mediator/disputes");
    await page.waitForLoadState("networkidle");

    await expect(page.getByText("Couldn't load disputes")).toBeVisible();
  });
});
