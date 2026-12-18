import { PactV3, MatchersV3 } from '@pact-foundation/pact';
import { searchApi } from '@/lib/api/search';

const { like, eachLike } = MatchersV3;

describe('Search API Pact Consumer Tests', () => {
  const provider = new PactV3({
    consumer: 'AmanaFrontend',
    provider: 'AmanaBackend',
    dir: './tests/pact/pacts',
  });

  const mockToken = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.mock-token';

  describe('GET /search - Global Search', () => {
    it('returns matching trades, users and contracts for a query', async () => {
      provider
        .given('trades, users and contracts matching the query exist')
        .uponReceiving('a global search request')
        .withRequest({
          method: 'GET',
          path: '/api/v1/search',
          query: { q: 'TRD' },
          headers: {
            Authorization: `Bearer ${mockToken}`,
          },
        })
        .willRespondWith({
          status: 200,
          headers: { 'Content-Type': 'application/json' },
          body: {
            trades: eachLike({
              id: like('TRD-FIXTURE-0001'),
              title: like('Trade TRD-FIXTURE-0001'),
              subtitle: like('5000 USDC'),
            }),
            users: eachLike({
              id: like('GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA001'),
              title: like('Buyer One'),
              subtitle: like('Buyer'),
            }),
            contracts: eachLike({
              id: like('CFIXTURE0001'),
              title: like('Escrow Contract'),
              subtitle: like('ACTIVE'),
            }),
          },
        });

      await provider.executeTest(async (mockServer) => {
        const originalApiUrl = process.env.NEXT_PUBLIC_API_URL;
        process.env.NEXT_PUBLIC_API_URL = mockServer.url;

        const result = await searchApi.query(mockToken, 'TRD');
        expect(result).toHaveProperty('trades');
        expect(result).toHaveProperty('users');
        expect(result).toHaveProperty('contracts');
        expect(result.trades[0]).toHaveProperty('id');
        expect(result.trades[0]).toHaveProperty('title');

        if (originalApiUrl) {
          process.env.NEXT_PUBLIC_API_URL = originalApiUrl;
        } else {
          delete process.env.NEXT_PUBLIC_API_URL;
        }
      });
    });
  });
});
