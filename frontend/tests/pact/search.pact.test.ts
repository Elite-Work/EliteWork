import { PactV3, MatchersV3 } from "@pact-foundation/pact";
import { searchApi } from "@/lib/api/search";

const { like, eachLike } = MatchersV3;

describe("Search API Pact Consumer Tests", () => {
  const provider = new PactV3({
    consumer: "AmanaFrontend",
    provider: "AmanaBackend",
    dir: "./tests/pact/pacts",
  });

  const mockToken = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.mock-token";

  describe("GET /search - Search the platform", () => {
    it("returns grouped search results", async () => {
      provider
        .given("the search service has matching records")
        .uponReceiving("a request to search for maize")
        .withRequest({
          method: "GET",
          path: "/api/v1/search",
          query: { q: "maize" },
          headers: { Authorization: `Bearer ${mockToken}` },
        })
        .willRespondWith({
          status: 200,
          headers: { "Content-Type": "application/json" },
          body: {
            trades: eachLike({
              id: like("trade-1"),
              title: like("Maize Trade"),
              subtitle: like("FUNDED"),
            }),
            users: eachLike({
              id: like("user-1"),
              title: like("Maize Farmer"),
            }),
            contracts: eachLike({
              id: like("contract-1"),
              title: like("Maize Escrow"),
            }),
          },
        });

      await provider.executeTest(async (mockServer) => {
        const originalUrl = process.env.NEXT_PUBLIC_API_URL;
        const originalPrefix = process.env.NEXT_PUBLIC_API_VERSION_PREFIX;
        process.env.NEXT_PUBLIC_API_URL = mockServer.url;
        process.env.NEXT_PUBLIC_API_VERSION_PREFIX = "";

        const result = await searchApi.query(mockToken, "maize");
        expect(result.trades.length).toBeGreaterThan(0);
        expect(result.users.length).toBeGreaterThan(0);
        expect(result.contracts.length).toBeGreaterThan(0);

        if (originalUrl) process.env.NEXT_PUBLIC_API_URL = originalUrl;
        else delete process.env.NEXT_PUBLIC_API_URL;
        if (originalPrefix) process.env.NEXT_PUBLIC_API_VERSION_PREFIX = originalPrefix;
        else delete process.env.NEXT_PUBLIC_API_VERSION_PREFIX;
      });
    });
  });
});
