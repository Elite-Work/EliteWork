import { PactV3, MatchersV3 } from "@pact-foundation/pact";
import { walletApi } from "@/lib/api/wallet";

const { like, eachLike } = MatchersV3;

describe("Wallet API Pact Consumer Tests", () => {
  const provider = new PactV3({
    consumer: "AmanaFrontend",
    provider: "AmanaBackend",
    dir: "./tests/pact/pacts",
  });

  const mockToken = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.mock-token";

  describe("GET /wallet/balance - Fetch wallet balance", () => {
    it("returns the wallet balance and asset", async () => {
      provider
        .given("a wallet has a balance")
        .uponReceiving("a request for the wallet balance")
        .withRequest({
          method: "GET",
          path: "/api/v1/wallet/balance",
          headers: { Authorization: `Bearer ${mockToken}` },
        })
        .willRespondWith({
          status: 200,
          headers: { "Content-Type": "application/json" },
          body: {
            balance: like("125.5000000"),
            asset: like("USDC"),
          },
        });

      await provider.executeTest(async (mockServer) => {
        const originalUrl = process.env.NEXT_PUBLIC_API_URL;
        const originalPrefix = process.env.NEXT_PUBLIC_API_VERSION_PREFIX;
        process.env.NEXT_PUBLIC_API_URL = mockServer.url;
        process.env.NEXT_PUBLIC_API_VERSION_PREFIX = "";

        const result = await walletApi.getBalance(mockToken);
        expect(result).toHaveProperty("balance");
        expect(result).toHaveProperty("asset");

        if (originalUrl) process.env.NEXT_PUBLIC_API_URL = originalUrl;
        else delete process.env.NEXT_PUBLIC_API_URL;
        if (originalPrefix) process.env.NEXT_PUBLIC_API_VERSION_PREFIX = originalPrefix;
        else delete process.env.NEXT_PUBLIC_API_VERSION_PREFIX;
      });
    });
  });

  describe("GET /wallet/path-payment-quote - Get a payment quote", () => {
    it("returns available payment routes", async () => {
      provider
        .given("a path payment route is available")
        .uponReceiving("a request for a path payment quote")
        .withRequest({
          method: "GET",
          path: "/api/v1/wallet/path-payment-quote",
          query: {
            sourceAmount: "100",
            sourceAsset: "USDC",
          },
        })
        .willRespondWith({
          status: 200,
          headers: { "Content-Type": "application/json" },
          body: {
            routes: eachLike({
              source_amount: like("100"),
              source_asset_type: like("credit_alphanum4"),
              destination_amount: like("99"),
              destination_asset_type: like("native"),
              path: [],
            }),
          },
        });

      await provider.executeTest(async (mockServer) => {
        const originalUrl = process.env.NEXT_PUBLIC_API_URL;
        const originalPrefix = process.env.NEXT_PUBLIC_API_VERSION_PREFIX;
        process.env.NEXT_PUBLIC_API_URL = mockServer.url;
        process.env.NEXT_PUBLIC_API_VERSION_PREFIX = "";

        const result = await walletApi.getPathPaymentQuote("100", "USDC");
        expect(result.routes).toBeDefined();

        if (originalUrl) process.env.NEXT_PUBLIC_API_URL = originalUrl;
        else delete process.env.NEXT_PUBLIC_API_URL;
        if (originalPrefix) process.env.NEXT_PUBLIC_API_VERSION_PREFIX = originalPrefix;
        else delete process.env.NEXT_PUBLIC_API_VERSION_PREFIX;
      });
    });
  });
});
