import {
  isProductionBuildEnvironment,
  resolveStellarConfig,
  STELLAR_NETWORKS,
} from './stellarConfig';

describe('resolveStellarConfig', () => {
  it('defaults to testnet outside production when no network is configured', () => {
    expect(resolveStellarConfig({ production: false })).toEqual({
      network: 'testnet',
      passphrase: STELLAR_NETWORKS.testnet.passphrase,
      rpcUrl: STELLAR_NETWORKS.testnet.rpcUrl,
    });
  });

  it('accepts explicit public settings in production', () => {
    expect(
      resolveStellarConfig({
        network: 'public',
        production: true,
      }),
    ).toEqual({
      network: 'public',
      passphrase: STELLAR_NETWORKS.public.passphrase,
      rpcUrl: STELLAR_NETWORKS.public.rpcUrl,
    });
  });

  it('accepts the public passphrase and an explicit https RPC override', () => {
    const result = resolveStellarConfig({
      network: STELLAR_NETWORKS.public.passphrase,
      rpcUrl: 'https://rpc.example.com/stellar',
      production: true,
    });

    expect(result.network).toBe('public');
    expect(result.passphrase).toBe(STELLAR_NETWORKS.public.passphrase);
    expect(result.rpcUrl).toBe('https://rpc.example.com/stellar');
  });

  it('accepts explicit testnet outside production', () => {
    const result = resolveStellarConfig({ network: 'testnet', production: false });
    expect(result.network).toBe('testnet');
    expect(result.rpcUrl).toBe(STELLAR_NETWORKS.testnet.rpcUrl);
  });

  describe('production guards', () => {
    it('rejects a missing network instead of falling back to testnet', () => {
      expect(() => resolveStellarConfig({ production: true })).toThrow(
        /EXPO_PUBLIC_STELLAR_NETWORK is not set/,
      );
    });

    it('rejects the testnet network name', () => {
      expect(() =>
        resolveStellarConfig({ network: 'testnet', production: true }),
      ).toThrow(/Refusing testnet Stellar settings in a production build/);
    });

    it('rejects the testnet passphrase', () => {
      expect(() =>
        resolveStellarConfig({
          network: STELLAR_NETWORKS.testnet.passphrase,
          production: true,
        }),
      ).toThrow(/Refusing testnet Stellar settings in a production build/);
    });

    it('rejects a stale testnet RPC override even when the network is public', () => {
      expect(() =>
        resolveStellarConfig({
          network: 'public',
          rpcUrl: 'https://soroban-testnet.stellar.org',
          production: true,
        }),
      ).toThrow(/testnet endpoint/);
    });

    it('requires an RPC endpoint for a custom production network', () => {
      expect(() =>
        resolveStellarConfig({ network: 'Private Network ; 2026', production: true }),
      ).toThrow(/custom Stellar network requires EXPO_PUBLIC_STELLAR_RPC_URL/);
    });
  });

  it('rejects a public network paired with a testnet RPC outside production too', () => {
    expect(() =>
      resolveStellarConfig({
        network: 'public',
        rpcUrl: 'https://horizon-testnet.stellar.org',
        production: false,
      }),
    ).toThrow(/testnet endpoint/);
  });

  it('rejects a testnet network paired with a public RPC', () => {
    expect(() =>
      resolveStellarConfig({
        network: 'testnet',
        rpcUrl: 'https://mainnet.sorobanrpc.com',
        production: false,
      }),
    ).toThrow(/public endpoint/);
  });

  it.each([
    'not a url',
    'ftp://rpc.example.com',
    'https://',
  ])('rejects invalid RPC URL %p', (rpcUrl) => {
    expect(() =>
      resolveStellarConfig({ network: 'testnet', rpcUrl, production: false }),
    ).toThrow(/Invalid EXPO_PUBLIC_STELLAR_RPC_URL/);
  });

  it('accepts http RPC URLs for local development', () => {
    const result = resolveStellarConfig({
      network: 'testnet',
      rpcUrl: 'http://localhost:8000/rpc',
      production: false,
    });
    expect(result.rpcUrl).toBe('http://localhost:8000/rpc');
  });
});

describe('isProductionBuildEnvironment', () => {
  it('detects a production EAS profile', () => {
    expect(isProductionBuildEnvironment({ EAS_BUILD_PROFILE: 'production' })).toBe(true);
  });

  it('keeps preview and development EAS profiles out of production', () => {
    expect(
      isProductionBuildEnvironment({
        EAS_BUILD_PROFILE: 'preview',
        NODE_ENV: 'production',
      }),
    ).toBe(false);
    expect(
      isProductionBuildEnvironment({
        EAS_BUILD_PROFILE: 'development',
        NODE_ENV: 'production',
      }),
    ).toBe(false);
  });

  it('uses NODE_ENV when no EAS profile or app env is set', () => {
    expect(isProductionBuildEnvironment({ NODE_ENV: 'production' })).toBe(true);
    expect(isProductionBuildEnvironment({ NODE_ENV: 'development' })).toBe(false);
  });

  it('never treats E2E mode as production', () => {
    expect(
      isProductionBuildEnvironment({
        EAS_BUILD_PROFILE: 'production',
        NODE_ENV: 'production',
        EXPO_PUBLIC_E2E_MODE: 'true',
      }),
    ).toBe(false);
  });

  it('recognizes an explicit production app env', () => {
    expect(isProductionBuildEnvironment({ EXPO_PUBLIC_APP_ENV: 'production' })).toBe(true);
    expect(isProductionBuildEnvironment({ APP_ENV: 'prod' })).toBe(true);
  });
});
