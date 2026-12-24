import {
  assertProductionMobileEnvironment,
  isProductionMobileBuild,
  PUBLIC_PASSPHRASE,
  PUBLIC_RPC_URL,
  resolveStellarNetworkConfig,
  TESTNET_PASSPHRASE,
  TESTNET_RPC_URL,
} from './stellarNetwork';

describe('mobile Stellar network policy (#815)', () => {
  describe('isProductionMobileBuild', () => {
    it('detects production from NODE_ENV, EAS profile, app env, and __DEV__', () => {
      expect(isProductionMobileBuild({ NODE_ENV: 'production' })).toBe(true);
      expect(isProductionMobileBuild({ EAS_BUILD_PROFILE: 'production' })).toBe(true);
      expect(isProductionMobileBuild({ EAS_BUILD_PROFILE: 'PROD' })).toBe(true);
      expect(isProductionMobileBuild({ APP_ENV: 'production' })).toBe(true);
      expect(isProductionMobileBuild({ EXPO_PUBLIC_APP_ENV: 'production' })).toBe(true);
      expect(isProductionMobileBuild({}, { isDev: false })).toBe(true);
    });

    it('treats development, test, preview, and debug builds as non-production', () => {
      expect(isProductionMobileBuild({ NODE_ENV: 'development' })).toBe(false);
      expect(isProductionMobileBuild({ NODE_ENV: 'test' })).toBe(false);
      expect(isProductionMobileBuild({ EAS_BUILD_PROFILE: 'preview' })).toBe(false);
      expect(isProductionMobileBuild({}, { isDev: true })).toBe(false);
    });
  });

  describe('development builds', () => {
    it('defaults to testnet passphrase and RPC', () => {
      expect(resolveStellarNetworkConfig({ NODE_ENV: 'development' })).toEqual({
        network: 'testnet',
        passphrase: TESTNET_PASSPHRASE,
        rpcUrl: TESTNET_RPC_URL,
      });
      expect(resolveStellarNetworkConfig({})).toEqual({
        network: 'testnet',
        passphrase: TESTNET_PASSPHRASE,
        rpcUrl: TESTNET_RPC_URL,
      });
    });

    it('accepts explicit public configuration and RPC overrides', () => {
      expect(
        resolveStellarNetworkConfig({
          EXPO_PUBLIC_STELLAR_NETWORK: 'public',
          EXPO_PUBLIC_STELLAR_RPC_URL: 'https://rpc.example.com',
        }),
      ).toEqual({
        network: 'public',
        passphrase: PUBLIC_PASSPHRASE,
        rpcUrl: 'https://rpc.example.com',
      });
    });

    it('accepts a full public passphrase', () => {
      expect(
        resolveStellarNetworkConfig({
          EXPO_PUBLIC_STELLAR_NETWORK: PUBLIC_PASSPHRASE,
        }).network,
      ).toBe('public');
    });
  });

  describe('production builds', () => {
    const prod = { NODE_ENV: 'production' };

    it('rejects a missing network instead of defaulting to testnet', () => {
      expect(() => resolveStellarNetworkConfig({ ...prod })).toThrow(
        /EXPO_PUBLIC_STELLAR_NETWORK=public/,
      );
    });

    it.each([
      ['testnet', 'testnet'],
      ['TESTNET', 'TESTNET'],
      ['testnet passphrase', TESTNET_PASSPHRASE],
      ['unknown value', 'staging'],
      ['custom secret passphrase', 'SOME-SECRET-PASSPHRASE'],
    ])('rejects %s in production', (_label, value) => {
      expect(() =>
        resolveStellarNetworkConfig({ ...prod, EXPO_PUBLIC_STELLAR_NETWORK: value }),
      ).toThrow(/non-public EXPO_PUBLIC_STELLAR_NETWORK/);
    });

    it('does not echo the rejected value in the error message', () => {
      const secret = 'SOME-SECRET-PASSPHRASE';
      expect(() =>
        resolveStellarNetworkConfig({ ...prod, EXPO_PUBLIC_STELLAR_NETWORK: secret }),
      ).not.toThrow(secret);
    });

    it('allows public network with the default mainnet RPC', () => {
      expect(
        resolveStellarNetworkConfig({ ...prod, EXPO_PUBLIC_STELLAR_NETWORK: 'public' }),
      ).toEqual({
        network: 'public',
        passphrase: PUBLIC_PASSPHRASE,
        rpcUrl: PUBLIC_RPC_URL,
      });
    });

    it('allows the public passphrase', () => {
      expect(
        resolveStellarNetworkConfig({
          ...prod,
          EXPO_PUBLIC_STELLAR_NETWORK: PUBLIC_PASSPHRASE,
        }).network,
      ).toBe('public');
    });

    it.each([
      'https://soroban-testnet.stellar.org',
      'https://horizon-testnet.stellar.org',
      'https://testnet.example.com/rpc',
      'https://rpc.example.com/testnet',
      'http://rpc.example.com',
      'https://user:pass@rpc.example.com',
      'ftp://rpc.example.com',
      'https://localhost/rpc',
      'http://127.0.0.1:8000/rpc',
      'https://192.168.1.10/rpc',
      'https://rpc',
      'not a url',
    ])('rejects unsafe EXPO_PUBLIC_STELLAR_RPC_URL %s', (rpcUrl) => {
      expect(() =>
        resolveStellarNetworkConfig({
          ...prod,
          EXPO_PUBLIC_STELLAR_NETWORK: 'public',
          EXPO_PUBLIC_STELLAR_RPC_URL: rpcUrl,
        }),
      ).toThrow(/EXPO_PUBLIC_STELLAR_RPC_URL/);
    });

    it('accepts a compliant custom https RPC endpoint', () => {
      expect(
        resolveStellarNetworkConfig({
          ...prod,
          EXPO_PUBLIC_STELLAR_NETWORK: 'public',
          EXPO_PUBLIC_STELLAR_RPC_URL: 'https://rpc.example.com/',
        }).rpcUrl,
      ).toBe('https://rpc.example.com');
    });

    it.each([
      'https://soroban-testnet.stellar.org',
      'http://api.example.com',
      'https://localhost:4000',
      'https://127.0.0.1:4000',
      'https://user:pass@api.example.com',
      'https://api',
    ])('rejects unsafe production EXPO_PUBLIC_API_URL %s', (apiUrl) => {
      expect(() =>
        resolveStellarNetworkConfig({
          ...prod,
          EXPO_PUBLIC_STELLAR_NETWORK: 'public',
          EXPO_PUBLIC_API_URL: apiUrl,
        }),
      ).toThrow(/EXPO_PUBLIC_API_URL/);
    });

    it('accepts a compliant production API URL', () => {
      expect(
        resolveStellarNetworkConfig({
          ...prod,
          EXPO_PUBLIC_STELLAR_NETWORK: 'public',
          EXPO_PUBLIC_API_URL: 'https://api.amana.example',
        }).network,
      ).toBe('public');
    });

    it('fails app.config validation for production EAS profile with defaults', () => {
      expect(() =>
        assertProductionMobileEnvironment({ EAS_BUILD_PROFILE: 'production' }),
      ).toThrow(/EXPO_PUBLIC_STELLAR_NETWORK=public/);
    });

    it('passes app.config validation for a valid production environment', () => {
      expect(() =>
        assertProductionMobileEnvironment({
          EAS_BUILD_PROFILE: 'production',
          EXPO_PUBLIC_STELLAR_NETWORK: 'public',
          EXPO_PUBLIC_API_URL: 'https://api.amana.example',
          EXPO_PUBLIC_STELLAR_RPC_URL: PUBLIC_RPC_URL,
        }),
      ).not.toThrow();
    });

    it('is a no-op for development app.config validation', () => {
      expect(() =>
        assertProductionMobileEnvironment({ EAS_BUILD_PROFILE: 'development' }),
      ).not.toThrow();
    });
  });
});
