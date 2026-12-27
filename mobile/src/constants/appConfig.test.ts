describe('app.config production endpoint guard (#815)', () => {
  const originalEnv = process.env;

  afterEach(() => {
    process.env = originalEnv;
    jest.resetModules();
  });

  it('loads the Expo config in development', () => {
    process.env = { ...originalEnv, NODE_ENV: 'test' };
    jest.resetModules();
    const config = require('../../app.config').default;
    expect(config.name).toBe('Amana');
    expect(config.slug).toBe('amana-mobile');
  });

  it('fails production config resolution when the network is missing or testnet', () => {
    process.env = {
      ...originalEnv,
      NODE_ENV: 'production',
      EXPO_PUBLIC_STELLAR_NETWORK: 'testnet',
    };
    jest.resetModules();
    expect(() => require('../../app.config')).toThrow(
      /non-public EXPO_PUBLIC_STELLAR_NETWORK/,
    );
  });

  it('succeeds production config resolution for a compliant public environment', () => {
    process.env = {
      ...originalEnv,
      NODE_ENV: 'production',
      EXPO_PUBLIC_STELLAR_NETWORK: 'public',
      EXPO_PUBLIC_API_URL: 'https://api.amana.example',
      EXPO_PUBLIC_STELLAR_RPC_URL: 'https://mainnet.sorobanrpc.com',
    };
    jest.resetModules();
    const config = require('../../app.config').default;
    expect(config.name).toBe('Amana');
  });
});
