import { PactV3, MatchersV3 } from "@pact-foundation/pact";
import { streamsApi } from "@/lib/api/streams";

const { like, regex, datetime } = MatchersV3;

describe("Streams API Pact Consumer Tests", () => {
  const provider = new PactV3({
    consumer: "AmanaFrontend",
    provider: "AmanaBackend",
    dir: "./tests/pact/pacts",
  });

  const mockToken = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.mock-token";
  const streamId = "stream-7f3a9c";

  describe("GET /streams/:id/remaining - Stream Remaining Amounts", () => {
    it("returns the vested, claimed and clawbackable amounts", async () => {
      provider
        .given("a stream exists with partially claimed vested funds")
        .uponReceiving("a request for a stream's remaining amounts")
        .withRequest({
          method: "GET",
          path: `/api/v1/streams/${streamId}/remaining`,
          headers: { Authorization: `Bearer ${mockToken}` },
        })
        .willRespondWith({
          status: 200,
          headers: { "Content-Type": "application/json" },
          body: {
            totalVested: regex("\\d+", "1000000"),
            claimed: regex("\\d+", "250000"),
            unclaimed: regex("\\d+", "750000"),
            pendingClawback: regex("\\d+", "0"),
            assetCode: like("USDC"),
            assetIssuer: like("GDNM7WSJ7VIUVK2TSZ2OQES5XR2663TZEIBFXRDT56B5IRLHERVWSXMU"),
            decimals: like(7),
          },
        });

      await provider.executeTest(async (mockServer) => {
        const originalUrl = process.env.NEXT_PUBLIC_API_URL;
        const originalPrefix = process.env.NEXT_PUBLIC_API_VERSION_PREFIX;
        process.env.NEXT_PUBLIC_API_URL = mockServer.url;
        process.env.NEXT_PUBLIC_API_VERSION_PREFIX = "";

        const result = await streamsApi.getRemaining(mockToken, streamId);
        expect(result).toHaveProperty("totalVested");
        expect(result).toHaveProperty("claimed");
        expect(result).toHaveProperty("unclaimed");
        expect(result).toHaveProperty("pendingClawback");

        if (originalUrl) process.env.NEXT_PUBLIC_API_URL = originalUrl;
        else delete process.env.NEXT_PUBLIC_API_URL;
        if (originalPrefix) process.env.NEXT_PUBLIC_API_VERSION_PREFIX = originalPrefix;
        else delete process.env.NEXT_PUBLIC_API_VERSION_PREFIX;
      });
    });
  });

  describe("POST /admin/streams/:id/clawback/preview - Clawback Preview", () => {
    it("returns the projected post-clawback balance", async () => {
      provider
        .given("an admin is authenticated and an actionable stream exists")
        .uponReceiving("a request to preview a stream clawback")
        .withRequest({
          method: "POST",
          path: `/admin/streams/${streamId}/clawback/preview`,
          headers: {
            Authorization: `Bearer ${mockToken}`,
            "Content-Type": "application/json",
          },
          body: { amount: "250000" },
        })
        .willRespondWith({
          status: 200,
          headers: { "Content-Type": "application/json" },
          body: {
            streamId: like(streamId),
            remainingVested: regex("\\d+", "750000"),
            requestedClawback: regex("\\d+", "250000"),
            postClawbackBalance: regex("\\d+", "500000"),
            preview: like(true),
            timestamp: datetime(
              "yyyy-MM-dd'T'HH:mm:ss.SSS'Z'",
              "2026-01-01T00:00:00.000Z",
            ),
          },
        });

      await provider.executeTest(async (mockServer) => {
        const originalUrl = process.env.NEXT_PUBLIC_API_URL;
        const originalPrefix = process.env.NEXT_PUBLIC_API_VERSION_PREFIX;
        process.env.NEXT_PUBLIC_API_URL = mockServer.url;
        process.env.NEXT_PUBLIC_API_VERSION_PREFIX = "";

        const result = await streamsApi.previewClawback(mockToken, streamId, {
          amount: "250000",
        });
        expect(result.streamId).toBeDefined();
        expect(result).toHaveProperty("remainingVested");
        expect(result).toHaveProperty("requestedClawback");
        expect(result).toHaveProperty("postClawbackBalance");
        expect(result.preview).toBe(true);

        if (originalUrl) process.env.NEXT_PUBLIC_API_URL = originalUrl;
        else delete process.env.NEXT_PUBLIC_API_URL;
        if (originalPrefix) process.env.NEXT_PUBLIC_API_VERSION_PREFIX = originalPrefix;
        else delete process.env.NEXT_PUBLIC_API_VERSION_PREFIX;
      });
    });
  });

  describe("POST /admin/streams/:id/suspend - Suspend Stream", () => {
    it("returns the suspended stream state", async () => {
      provider
        .given("an admin is authenticated and a suspendable stream exists")
        .uponReceiving("a request to suspend a stream")
        .withRequest({
          method: "POST",
          path: `/admin/streams/${streamId}/suspend`,
          headers: {
            Authorization: `Bearer ${mockToken}`,
            "Content-Type": "application/json",
          },
          body: { reason: "Suspicious counterparty activity" },
        })
        .willRespondWith({
          status: 200,
          headers: { "Content-Type": "application/json" },
          body: {
            streamId: like(streamId),
            status: like("suspended"),
            suspendedBy: like("GDNM7WSJ7VIUVK2TSZ2OQES5XR2663TZEIBFXRDT56B5IRLHERVWSXMU"),
            suspendedAt: datetime(
              "yyyy-MM-dd'T'HH:mm:ss.SSS'Z'",
              "2026-01-01T00:00:00.000Z",
            ),
            reason: like("Suspicious counterparty activity"),
            reversible: like(true),
          },
        });

      await provider.executeTest(async (mockServer) => {
        const originalUrl = process.env.NEXT_PUBLIC_API_URL;
        const originalPrefix = process.env.NEXT_PUBLIC_API_VERSION_PREFIX;
        process.env.NEXT_PUBLIC_API_URL = mockServer.url;
        process.env.NEXT_PUBLIC_API_VERSION_PREFIX = "";

        const result = await streamsApi.suspend(mockToken, streamId, {
          reason: "Suspicious counterparty activity",
        });
        expect(result.streamId).toBeDefined();
        expect(result.status).toBe("suspended");
        expect(result).toHaveProperty("suspendedBy");
        expect(result).toHaveProperty("reversible");

        if (originalUrl) process.env.NEXT_PUBLIC_API_URL = originalUrl;
        else delete process.env.NEXT_PUBLIC_API_URL;
        if (originalPrefix) process.env.NEXT_PUBLIC_API_VERSION_PREFIX = originalPrefix;
        else delete process.env.NEXT_PUBLIC_API_VERSION_PREFIX;
      });
    });
  });

  describe("POST /admin/streams/:id/resume - Resume Stream", () => {
    it("returns the resumed stream state", async () => {
      provider
        .given("an admin is authenticated and a suspended stream exists")
        .uponReceiving("a request to resume a stream")
        .withRequest({
          method: "POST",
          path: `/admin/streams/${streamId}/resume`,
          headers: {
            Authorization: `Bearer ${mockToken}`,
            "Content-Type": "application/json",
          },
          body: { note: "Counterparty cleared after review" },
        })
        .willRespondWith({
          status: 200,
          headers: { "Content-Type": "application/json" },
          body: {
            streamId: like(streamId),
            status: like("active"),
            resumedBy: like("GDNM7WSJ7VIUVK2TSZ2OQES5XR2663TZEIBFXRDT56B5IRLHERVWSXMU"),
            resumedAt: datetime(
              "yyyy-MM-dd'T'HH:mm:ss.SSS'Z'",
              "2026-01-01T00:00:00.000Z",
            ),
            note: like("Counterparty cleared after review"),
          },
        });

      await provider.executeTest(async (mockServer) => {
        const originalUrl = process.env.NEXT_PUBLIC_API_URL;
        const originalPrefix = process.env.NEXT_PUBLIC_API_VERSION_PREFIX;
        process.env.NEXT_PUBLIC_API_URL = mockServer.url;
        process.env.NEXT_PUBLIC_API_VERSION_PREFIX = "";

        const result = await streamsApi.resume(mockToken, streamId, {
          note: "Counterparty cleared after review",
        });
        expect(result.streamId).toBeDefined();
        expect(result.status).toBe("active");
        expect(result).toHaveProperty("resumedBy");
        expect(result).toHaveProperty("note");

        if (originalUrl) process.env.NEXT_PUBLIC_API_URL = originalUrl;
        else delete process.env.NEXT_PUBLIC_API_URL;
        if (originalPrefix) process.env.NEXT_PUBLIC_API_VERSION_PREFIX = originalPrefix;
        else delete process.env.NEXT_PUBLIC_API_VERSION_PREFIX;
      });
    });
  });
});
