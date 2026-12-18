import { PactV3, MatchersV3 } from "@pact-foundation/pact";
import { adminApi } from "@/lib/api/admin";

const { like, eachLike } = MatchersV3;

describe("Admin API Pact Consumer Tests", () => {
  const provider = new PactV3({
    consumer: "AmanaFrontend",
    provider: "AmanaBackend",
    dir: "./tests/pact/pacts",
  });

  const mockToken = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.mock-token";

  describe("GET /admin/features - List feature flags", () => {
    it("returns the configured feature flags", async () => {
      provider
        .given("an admin is authenticated")
        .uponReceiving("a request to list admin feature flags")
        .withRequest({
          method: "GET",
          path: "/admin/features",
          headers: { Authorization: `Bearer ${mockToken}` },
        })
        .willRespondWith({
          status: 200,
          headers: { "Content-Type": "application/json" },
          body: {
            flags: eachLike({
              enabled: like(true),
              rolloutPercentage: like(100),
            }),
          },
        });

      await provider.executeTest(async (mockServer) => {
        const originalUrl = process.env.NEXT_PUBLIC_API_URL;
        process.env.NEXT_PUBLIC_API_URL = mockServer.url;

        const result = await adminApi.features.list(mockToken);
        expect(result.flags).toBeDefined();

        if (originalUrl) process.env.NEXT_PUBLIC_API_URL = originalUrl;
        else delete process.env.NEXT_PUBLIC_API_URL;
      });
    });
  });

  describe("POST /admin/contract/mediators - Add mediator", () => {
    it("returns an unsigned transaction", async () => {
      provider
        .given("an admin is authenticated")
        .uponReceiving("a request to add a mediator")
        .withRequest({
          method: "POST",
          path: "/admin/contract/mediators",
          headers: {
            Authorization: `Bearer ${mockToken}`,
            "Content-Type": "application/json",
          },
          body: { mediatorAddress: "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA001" },
        })
        .willRespondWith({
          status: 200,
          headers: { "Content-Type": "application/json" },
          body: { unsignedXdr: like("AAAAAgAAAAA=") },
        });

      await provider.executeTest(async (mockServer) => {
        const originalUrl = process.env.NEXT_PUBLIC_API_URL;
        process.env.NEXT_PUBLIC_API_URL = mockServer.url;

        const result = await adminApi.contract.addMediator(mockToken, {
          mediatorAddress: "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA001",
        });
        expect(result.unsignedXdr).toEqual(expect.any(String));

        if (originalUrl) process.env.NEXT_PUBLIC_API_URL = originalUrl;
        else delete process.env.NEXT_PUBLIC_API_URL;
      });
    });
  });
});
