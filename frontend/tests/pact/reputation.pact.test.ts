import { PactV3, MatchersV3 } from "@pact-foundation/pact";
import { reputationApi } from "@/lib/api/reputation";

const { like, eachLike, datetime, integer } = MatchersV3;

describe("Reputation API Pact Consumer Tests", () => {
  const provider = new PactV3({
    consumer: "AmanaFrontend",
    provider: "AmanaBackend",
    dir: "./tests/pact/pacts",
  });

  const mockToken = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.mock-token";

  describe("GET /users/me/reputation - My Reputation", () => {
    it("returns the authenticated user's reputation summary and history", async () => {
      provider
        .given("an authenticated user with trade history")
        .uponReceiving("a request for the authenticated user's reputation")
        .withRequest({
          method: "GET",
          path: "/api/v1/users/me/reputation",
          headers: { Authorization: `Bearer ${mockToken}` },
        })
        .willRespondWith({
          status: 200,
          headers: { "Content-Type": "application/json" },
          body: {
            trustScore: integer(75),
            totalTrades: integer(6),
            completedTrades: integer(5),
            disputedTrades: integer(1),
            successRate: like(83.3),
            history: eachLike({
              id: like("trade-4294967297"),
              event: like("Completed trade as buyer (42949672...)"),
              impact: integer(5),
              impactLabel: like("+5"),
              timestamp: datetime(
                "yyyy-MM-dd'T'HH:mm:ss.SSS'Z'",
                "2026-01-01T00:00:00.000Z",
              ),
              type: like("trade_completed"),
            }),
          },
        });

      await provider.executeTest(async (mockServer) => {
        const originalUrl = process.env.NEXT_PUBLIC_API_URL;
        const originalPrefix = process.env.NEXT_PUBLIC_API_VERSION_PREFIX;
        process.env.NEXT_PUBLIC_API_URL = mockServer.url;
        process.env.NEXT_PUBLIC_API_VERSION_PREFIX = "";

        const result = await reputationApi.getMyReputation(mockToken);
        expect(result).toHaveProperty("trustScore");
        expect(result).toHaveProperty("totalTrades");
        expect(result).toHaveProperty("completedTrades");
        expect(result).toHaveProperty("disputedTrades");
        expect(result).toHaveProperty("successRate");
        expect(Array.isArray(result.history)).toBe(true);

        if (originalUrl) process.env.NEXT_PUBLIC_API_URL = originalUrl;
        else delete process.env.NEXT_PUBLIC_API_URL;
        if (originalPrefix) process.env.NEXT_PUBLIC_API_VERSION_PREFIX = originalPrefix;
        else delete process.env.NEXT_PUBLIC_API_VERSION_PREFIX;
      });
    });
  });

  describe("GET /users/:address/reputation - Public Reputation", () => {
    it("returns a wallet's reputation without authentication", async () => {
      provider
        .given("a wallet with a completed trade history")
        .uponReceiving("a request for a public wallet reputation")
        .withRequest({
          method: "GET",
          path: "/api/v1/users/GDNM7WSJ7VIUVK2TSZ2OQES5XR2663TZEIBFXRDT56B5IRLHERVWSXMU/reputation",
        })
        .willRespondWith({
          status: 200,
          headers: { "Content-Type": "application/json" },
          body: {
            trustScore: integer(92),
            totalTrades: integer(24),
            completedTrades: integer(23),
            disputedTrades: integer(0),
            successRate: like(95.8),
            history: eachLike({
              id: like("dispute-1"),
              event: like("Dispute on trade 42949672... was resolved"),
              impact: integer(-10),
              impactLabel: like("-10"),
              timestamp: datetime(
                "yyyy-MM-dd'T'HH:mm:ss.SSS'Z'",
                "2026-01-01T00:00:00.000Z",
              ),
              type: like("dispute_resolved"),
            }),
          },
        });

      await provider.executeTest(async (mockServer) => {
        const originalUrl = process.env.NEXT_PUBLIC_API_URL;
        const originalPrefix = process.env.NEXT_PUBLIC_API_VERSION_PREFIX;
        process.env.NEXT_PUBLIC_API_URL = mockServer.url;
        process.env.NEXT_PUBLIC_API_VERSION_PREFIX = "";

        const result = await reputationApi.getUserReputation(
          "GDNM7WSJ7VIUVK2TSZ2OQES5XR2663TZEIBFXRDT56B5IRLHERVWSXMU",
        );
        expect(result).toHaveProperty("trustScore");
        expect(result).toHaveProperty("history");

        if (originalUrl) process.env.NEXT_PUBLIC_API_URL = originalUrl;
        else delete process.env.NEXT_PUBLIC_API_URL;
        if (originalPrefix) process.env.NEXT_PUBLIC_API_VERSION_PREFIX = originalPrefix;
        else delete process.env.NEXT_PUBLIC_API_VERSION_PREFIX;
      });
    });
  });
});
