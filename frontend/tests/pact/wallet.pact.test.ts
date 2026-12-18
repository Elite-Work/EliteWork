import { PactV3, MatchersV3 } from '@pact-foundation/pact';
import { walletApi } from '@/lib/api/wallet';

const { like, eachLike } = MatchersV3;

describe('Wallet API Pact Consumer Tests', () => {
  const provider = new PactV3({
    consumer: 'AmanaFrontend',
    provider: 'AmanaBackend',
    dir: './tests/pact/pacts',
  });

  const mockToken = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.mock-token';

  describe('GET /wallet/balance - Get Balance', () => {
    it('returns the authenticated wallet USDC balance', async () => {
      provider
        .given('the user has a wallet with a USDC balance')
        .uponReceiving('a request to get the wallet balance')
        .withRequest({
          method: 'GET',
          path: '/api/v1/wallet/balance',
          headers: {
            Authorization: `Bearer ${mockToken}`,
          },
        })
        .willRespondWith({
          status: 200,
          headers: { 'Content-Type': 'application/json' },
          body: {
            balance: like('1250.00'),
            asset: like('USDC'),
          },
        });

      await provider.executeTest(async (mockServer) => {
        const originalApiUrl = process.env.NEXT_PUBLIC_API_URL;
        process.env.NEXT_PUBLIC_API_URL = mockServer.url;

        const result = await walletApi.getBalance(mockToken);
        expect(result).toHaveProperty('balance');
        expect(result).toHaveProperty('asset');

        if (originalApiUrl) {
          process.env.NEXT_PUBLIC_API_URL = originalApiUrl;
        } else {
          delete process.env.NEXT_PUBLIC_API_URL;
        }
      });
    });
  });

  describe('GET /wallet/path-payment-quote - Get Path Payment Quote', () => {
    it('returns path payment routes for a source asset with an issuer', async () => {
      provider
        .given('a path payment route exists for the requested asset')
        .uponReceiving('a request for a path payment quote with an asset issuer')
        .withRequest({
          method: 'GET',
          path: '/api/v1/wallet/path-payment-quote',
          query: {
            sourceAmount: '100',
            sourceAsset: 'NGN',
            sourceAssetIssuer: 'GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA001',
          },
          headers: {
            Authorization: `Bearer ${mockToken}`,
          },
        })
        .willRespondWith({
          status: 200,
          headers: { 'Content-Type': 'application/json' },
          body: {
            routes: eachLike({
              source_amount: like('100.0000000'),
              source_asset_type: like('credit_alphanum4'),
              source_asset_code: like('NGN'),
              destination_amount: like('0.0700000'),
              destination_asset_type: like('native'),
              path: [],
            }),
          },
        });

      await provider.executeTest(async (mockServer) => {
        const originalApiUrl = process.env.NEXT_PUBLIC_API_URL;
        process.env.NEXT_PUBLIC_API_URL = mockServer.url;

        const result = await walletApi.getPathPaymentQuote(
          '100',
          'NGN',
          'GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA001',
        );
        expect(result).toHaveProperty('routes');
        expect(result.routes.length).toBeGreaterThan(0);
        expect(result.routes[0]).toHaveProperty('destination_amount');

        if (originalApiUrl) {
          process.env.NEXT_PUBLIC_API_URL = originalApiUrl;
        } else {
          delete process.env.NEXT_PUBLIC_API_URL;
        }
      });
    });

    it('returns path payment routes for a native source asset without an issuer', async () => {
      provider
        .given('a path payment route exists for the native asset')
        .uponReceiving('a request for a path payment quote without an asset issuer')
        .withRequest({
          method: 'GET',
          path: '/api/v1/wallet/path-payment-quote',
          query: {
            sourceAmount: '250',
            sourceAsset: 'native',
          },
          headers: {
            Authorization: `Bearer ${mockToken}`,
          },
        })
        .willRespondWith({
          status: 200,
          headers: { 'Content-Type': 'application/json' },
          body: {
            routes: eachLike({
              source_amount: like('250.0000000'),
              source_asset_type: like('native'),
              destination_amount: like('250.0000000'),
              destination_asset_type: like('credit_alphanum4'),
              destination_asset_code: like('USDC'),
              path: [],
            }),
          },
        });

      await provider.executeTest(async (mockServer) => {
        const originalApiUrl = process.env.NEXT_PUBLIC_API_URL;
        process.env.NEXT_PUBLIC_API_URL = mockServer.url;

        const result = await walletApi.getPathPaymentQuote('250', 'native');
        expect(result).toHaveProperty('routes');
        expect(result.routes[0]).toHaveProperty('source_amount');

        if (originalApiUrl) {
          process.env.NEXT_PUBLIC_API_URL = originalApiUrl;
        } else {
          delete process.env.NEXT_PUBLIC_API_URL;
        }
      });
    });
  });
});
