import { expect, test, type Page } from "@playwright/test";

const USER_ADDRESS =
  "GDNM7WSJ7VIUVK2TSZ2OQES5XR2663TZEIBFXRDT56B5IRLHERVWSXMU";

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

async function seedAuthenticatedWallet(page: Page, address = USER_ADDRESS) {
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

test.describe("Streams Page E2E (#265)", () => {
  test("renders the streams overview page and navigates to the example stream", async ({
    page,
  }) => {
    await seedAuthenticatedWallet(page);

    await page.route("**/streams/example-stream-123/remaining", async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          totalVested: "10000000000",
          claimed: "4000000000",
          unclaimed: "6000000000",
          pendingClawback: "0",
          assetCode: "USDC",
          decimals: 7,
        }),
      });
    });

    await page.goto("/streams");
    await page.waitForLoadState("networkidle");

    await expect(
      page.getByRole("heading", { name: "Vested Token Streams" }),
    ).toBeVisible();
    await expect(page.getByText("Stream List Coming Soon")).toBeVisible();
    await expect(page.getByText("/streams/[streamId]")).toBeVisible();
    await expect(
      page.getByRole("link", { name: "Back to Home" }),
    ).toHaveAttribute("href", "/");

    // Navigate via Quick Access example stream link
    await page.getByRole("link", { name: "View Example Stream" }).click();
    await page.waitForURL("**/streams/example-stream-123");

    await expect(
      page.getByRole("heading", { name: "Stream Details" }),
    ).toBeVisible();
    await expect(page.getByText("example-stream-123").first()).toBeVisible();
    await expect(page.getByText("Total Vested")).toBeVisible();
    await expect(page.getByText("Claimed", { exact: true })).toBeVisible();
    await expect(page.getByText("Unclaimed", { exact: true })).toBeVisible();
    await expect(page.getByText("Pending Clawback")).toBeVisible();
    await expect(page.getByText("40.00% claimed")).toBeVisible();
    await expect(page.getByText("60.00% remaining")).toBeVisible();
  });

  test("prompts authentication on stream detail page when unauthenticated", async ({
    page,
  }) => {
    await page.goto("/streams/example-stream-123");
    await page.waitForLoadState("networkidle");

    await expect(page.getByText("Authentication Required")).toBeVisible();
    await expect(
      page.getByText(
        "Please connect your wallet and sign in to view stream details.",
      ),
    ).toBeVisible();
  });

  test("displays error state when stream remaining endpoint fails", async ({
    page,
  }) => {
    await seedAuthenticatedWallet(page);

    await page.route("**/streams/missing-stream/remaining", async (route) => {
      await route.fulfill({
        status: 404,
        contentType: "application/json",
        body: JSON.stringify({ error: "Stream not found" }),
      });
    });

    await page.goto("/streams/missing-stream");
    await page.waitForLoadState("networkidle");

    await expect(page.getByText("Failed to load stream")).toBeVisible();
  });
});
