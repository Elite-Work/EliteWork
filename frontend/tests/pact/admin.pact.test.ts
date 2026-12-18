import { PactV3, MatchersV3 } from '@pact-foundation/pact';
import { adminApi, AdminApiError } from '@/lib/api/admin';

const { like, eachLike } = MatchersV3;

describe('Admin API Pact Consumer Tests', () => {
  const provider = new PactV3({
    consumer: 'AmanaFrontend',
    provider: 'AmanaBackend',
    dir: './tests/pact/pacts',
  });

  const mockToken = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.mock-admin-token';

  describe('GET /api/admin/auth/claims - Get Admin Claims', () => {
    it('returns the claims of the authenticated admin token', async () => {
      provider
        .given('the caller holds a valid admin token')
        .uponReceiving('a request for the admin token claims')
        .withRequest({
          method: 'GET',
          path: '/api/admin/auth/claims',
          headers: {
            Authorization: `Bearer ${mockToken}`,
          },
        })
        .willRespondWith({
          status: 200,
          headers: { 'Content-Type': 'application/json' },
          body: {
            walletAddress: like('GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA001'),
            tokenId: like('jti-fixture-0001'),
            issuedAt: like('2026-01-15T10:00:00.000Z'),
            expiresAt: like('2026-01-15T11:00:00.000Z'),
            issuer: like('amana-backend'),
            audience: like('amana-admin'),
          },
        });

      await provider.executeTest(async (mockServer) => {
        const originalApiUrl = process.env.NEXT_PUBLIC_API_URL;
        process.env.NEXT_PUBLIC_API_URL = mockServer.url;

        const result = await adminApi.auth.claims(mockToken);
        expect(result.walletAddress).toBeDefined();
        expect(result).toHaveProperty('tokenId');
        expect(result).toHaveProperty('expiresAt');

        if (originalApiUrl) {
          process.env.NEXT_PUBLIC_API_URL = originalApiUrl;
        } else {
          delete process.env.NEXT_PUBLIC_API_URL;
        }
      });
    });

    it('maps a non-admin token to a forbidden AdminApiError', async () => {
      provider
        .given('the caller holds a token without admin rights')
        .uponReceiving('a request for admin claims with a non-admin token')
        .withRequest({
          method: 'GET',
          path: '/api/admin/auth/claims',
          headers: {
            Authorization: `Bearer ${mockToken}`,
          },
        })
        .willRespondWith({
          status: 403,
          headers: { 'Content-Type': 'application/json' },
          body: {
            error: like('Admin access required'),
          },
        });

      await provider.executeTest(async (mockServer) => {
        const originalApiUrl = process.env.NEXT_PUBLIC_API_URL;
        process.env.NEXT_PUBLIC_API_URL = mockServer.url;

        const error = await adminApi.auth.claims(mockToken).catch((e: unknown) => e);
        expect(error).toBeInstanceOf(AdminApiError);
        expect(error).toMatchObject({ reason: 'forbidden', status: 403 });

        if (originalApiUrl) {
          process.env.NEXT_PUBLIC_API_URL = originalApiUrl;
        } else {
          delete process.env.NEXT_PUBLIC_API_URL;
        }
      });
    });
  });

  describe('GET /api/admin/dlq - List Dead-Letter Events', () => {
    it('returns the dead-letter event summaries for a queue', async () => {
      provider
        .given('the webhooks dead-letter queue has failed events')
        .uponReceiving('a request to list dead-letter event summaries')
        .withRequest({
          method: 'GET',
          path: '/api/admin/dlq',
          query: { queue: 'webhooks', page: '1', limit: '10' },
          headers: {
            Authorization: `Bearer ${mockToken}`,
          },
        })
        .willRespondWith({
          status: 200,
          headers: { 'Content-Type': 'application/json' },
          body: {
            queue: like('webhooks'),
            depth: like(1),
            page: like(1),
            limit: like(10),
            events: eachLike({
              eventId: like('evt-fixture-0001'),
              queue: like('webhooks'),
              jobName: like('deliver-webhook'),
              payloadHash: like('sha256-fixture-0001'),
              failureReason: like('Connection refused'),
              errorClass: like('ECONNREFUSED'),
              retryCount: like(5),
              failedAt: like('2026-01-15T10:00:00.000Z'),
            }),
          },
        });

      await provider.executeTest(async (mockServer) => {
        const originalApiUrl = process.env.NEXT_PUBLIC_API_URL;
        process.env.NEXT_PUBLIC_API_URL = mockServer.url;

        const result = await adminApi.dlq.list(mockToken, { queue: 'webhooks', page: 1, limit: 10 });
        expect(result.queue).toBe('webhooks');
        expect(result.depth).toBeGreaterThanOrEqual(0);
        expect(result.events.length).toBeGreaterThan(0);
        expect(result.events[0]).toHaveProperty('eventId');
        expect(result.events[0]).toHaveProperty('failureReason');

        if (originalApiUrl) {
          process.env.NEXT_PUBLIC_API_URL = originalApiUrl;
        } else {
          delete process.env.NEXT_PUBLIC_API_URL;
        }
      });
    });
  });

  describe('POST /api/admin/dlq/:queue/:jobId/replay - Replay Dead-Letter Event', () => {
    it('re-enqueues the dead-lettered job and returns the replayed job ID', async () => {
      provider
        .given('the webhooks dead-letter queue has job job-fixture-0001')
        .uponReceiving('a request to replay a dead-lettered job')
        .withRequest({
          method: 'POST',
          path: '/api/admin/dlq/webhooks/job-fixture-0001/replay',
          headers: {
            Authorization: `Bearer ${mockToken}`,
          },
        })
        .willRespondWith({
          status: 200,
          headers: { 'Content-Type': 'application/json' },
          body: {
            success: true,
            queue: like('webhooks'),
            replayedJobId: like('job-fixture-0002'),
          },
        });

      await provider.executeTest(async (mockServer) => {
        const originalApiUrl = process.env.NEXT_PUBLIC_API_URL;
        process.env.NEXT_PUBLIC_API_URL = mockServer.url;

        const result = await adminApi.dlq.replay(mockToken, 'webhooks', 'job-fixture-0001');
        expect(result.success).toBe(true);
        expect(result.queue).toBe('webhooks');
        expect(result.replayedJobId).toBeDefined();

        if (originalApiUrl) {
          process.env.NEXT_PUBLIC_API_URL = originalApiUrl;
        } else {
          delete process.env.NEXT_PUBLIC_API_URL;
        }
      });
    });
  });
});
