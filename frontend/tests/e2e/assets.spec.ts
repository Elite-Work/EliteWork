import { expect, test, type Page } from "@playwright/test";

const BUYER_ADDRESS =
  "GDNM7WSJ7VIUVK2TSZ2OQES5XR2663TZEIBFXRDT56B5IRLHERVWSXMU";
const SELLER_ADDRESS_A =
  "GA4T33YK6H6D5E7ZQY5W3J2L7F8K9B0N1M2P3Q4R5S6T7U8V9W0X1Y2Z3";
const SELLER_ADDRESS_B =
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

async function seedAuthenticatedWallet(page: Page, address = BUYER_ADDRESS) {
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

const SAMPLE_TRADES = [
  {
    tradeId: "TRADE-ALPHA-0001",
    buyerAddress: BUYER_ADDRESS,
    sellerAddress: SELLER_ADDRESS_A,
    amountCngn: "50000",
    status: "FUNDED",
    buyerLossBps: 5000,
    sellerLossBps: 5000,
    createdAt: "2026-10-12T10:00:00.000Z",
    eta: "2026-12-30T10:00:00.000Z",
    carrier: "Amana Logistics",
  },
  {
    tradeId: "TRADE-BETA-0002",
    buyerAddress: BUYER_ADDRESS,
    sellerAddress: SELLER_ADDRESS_B,
    amountCngn: "25000",
    status: "DISPUTED",
    buyerLossBps: 4000,
    sellerLossBps: 6000,
    createdAt: "2026-10-10T09:00:00.000Z",
  },
  {
    tradeId: "TRADE-GAMMA-0003",
    buyerAddress: BUYER_ADDRESS,
    sellerAddress: SELLER_ADDRESS_A,
    amountCngn: "75000",
    status: "SETTLED",
    buyerLossBps: 5000,
    sellerLossBps: 5000,
    createdAt: "2026-10-01T08:00:00.000Z",
  },
];

async function mockAssetsApi(page: Page) {
  await page.route("**/trades/stats", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        totalVolume: 150000,
        openTrades: 2,
        totalTrades: 3,
      }),
    });
  });

  await page.route("**/wallet/balance", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        balance: "42500.5",
        asset: "cNGN",
      }),
    });
  });

  await page.route("**/trades?**", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        items: SAMPLE_TRADES,
        pagination: { page: 1, limit: 100, total: SAMPLE_TRADES.length, totalPages: 1 },
      }),
    });
  });

  await page.route("**/trades/TRADE-ALPHA-0001", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify(SAMPLE_TRADES[0]),
    });
  });

  await page.route("**/trades/TRADE-ALPHA-0001/history", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        events: [
          {
            eventType: "trade_created",
            actor: "buyer",
            timestamp: "2026-10-12T10:00:00.000Z",
            metadata: { amount: "50000" },
          },
        ],
      }),
    });
  });
}

test.describe("Assets Page E2E (#266)", () => {
  test("displays portfolio summary, filters asset positions, and navigates to asset detail", async ({
    page,
  }) => {
    await seedAuthenticatedWallet(page);
    await mockAssetsApi(page);

    await page.goto("/assets");
    await page.waitForLoadState("networkidle");

    await expect(
      page.getByRole("heading", { name: "Asset Management" }),
    ).toBeVisible();
    await expect(page.getByText("150,000 cNGN")).toBeVisible();
    await expect(page.getByText("42,500.5 cNGN")).toBeVisible();
    await expect(
      page.getByRole("heading", { name: "Asset Allocation" }),
    ).toBeVisible();
    await expect(
      page.getByRole("heading", { name: "Asset Positions" }),
    ).toBeVisible();

    // All three positions are initially rendered
    await expect(page.getByLabel("View asset TRADE-ALPHA-0001")).toBeVisible();
    await expect(page.getByLabel("View asset TRADE-BETA-0002")).toBeVisible();
    await expect(page.getByLabel("View asset TRADE-GAMMA-0003")).toBeVisible();

    // Filter by Disputed status
    const disputedBtn = page.getByRole("button", { name: "Disputed" });
    await disputedBtn.click();
    await expect(disputedBtn).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByLabel("View asset TRADE-BETA-0002")).toBeVisible();
    await expect(
      page.getByLabel("View asset TRADE-ALPHA-0001"),
    ).not.toBeVisible();

    // Reset filter to All and search by trade ID
    await page.getByRole("button", { name: "All" }).click();
    const searchInput = page.getByLabel("Search assets");
    await searchInput.fill("ALPHA");
    await expect(page.getByLabel("View asset TRADE-ALPHA-0001")).toBeVisible();
    await expect(
      page.getByLabel("View asset TRADE-BETA-0002"),
    ).not.toBeVisible();

    // Navigate to asset detail page
    await page.getByLabel("View asset TRADE-ALPHA-0001").click();
    await page.waitForURL("**/assets/TRADE-ALPHA-0001");
    await expect(page.getByText(/TRADE-ALPHA-0001/i).first()).toBeVisible();
  });

  test("shows empty state when search matches no assets", async ({ page }) => {
    await seedAuthenticatedWallet(page);
    await mockAssetsApi(page);

    await page.goto("/assets");
    await page.waitForLoadState("networkidle");

    await page.getByLabel("Search assets").fill("NON-EXISTENT-TRADE-999");
    await expect(page.getByText("No assets found")).toBeVisible();
    await expect(
      page.getByText("Try adjusting your search or filter."),
    ).toBeVisible();
  });

  test("shows wallet connection prompt when unauthenticated", async ({
    page,
  }) => {
    await page.goto("/assets");
    await page.waitForLoadState("networkidle");

    await expect(page.getByText("Connect your wallet")).toBeVisible();
    await expect(
      page.getByRole("button", { name: /connect freighter|sign in/i }),
    ).toBeVisible();
  });
});
