/**
 * Pure Stellar network/RPC configuration and validation.
 *
 * Kept free of React Native imports so `app.config.ts` can evaluate the same
 * rules during an Expo/EAS build that the runtime uses in `stellar.ts`.
 */
export type StellarNetworkName = 'testnet' | 'public' | 'custom';

export const STELLAR_NETWORKS = {
  testnet: {
    name: 'testnet',
    passphrase: 'Test SDF Network ; September 2015',
    rpcUrl: 'https://soroban-testnet.stellar.org',
  },
  public: {
    name: 'public',
    passphrase: 'Public Global Stellar Network ; September 2015',
    rpcUrl: 'https://mainnet.sorobanrpc.com',
  },
} as const;

export interface StellarConfig {
  network: StellarNetworkName;
  passphrase: string;
  rpcUrl: string;
}

export interface StellarConfigInput {
  network?: string;
  rpcUrl?: string;
  production?: boolean;
}

export interface BuildEnvironment {
  EAS_BUILD_PROFILE?: string;
  NODE_ENV?: string;
  EXPO_PUBLIC_APP_ENV?: string;
  APP_ENV?: string;
  EXPO_PUBLIC_E2E_MODE?: string;
}

const TESTNET_RPC_PATTERN = /(^|[./-])testnet([./-]|$)|soroban-testnet|horizon-testnet/i;
const PUBLIC_RPC_PATTERN = /mainnet|sorobanrpc\.com|horizon\.stellar\.org/i;
const TESTNET_PASSPHRASE_PATTERN = /testnet|test sdf/i;
const PUBLIC_PASSPHRASE_PATTERN = /public global stellar|mainnet|pubnet/i;

function isProductionProfile(value: string): boolean {
  const normalized = value.trim().toLowerCase();
  return normalized === 'production' || normalized === 'prod' || normalized.startsWith('production-');
}

/**
 * Decide whether the current Expo config/runtime target is a production build.
 *
 * `EXPO_PUBLIC_E2E_MODE=true` always opts out: Detox builds run against testnet.
 * An explicit EAS profile wins over `NODE_ENV` so staging/preview profiles may
 * still use testnet even when their JS bundle is built in production mode.
 */
export function isProductionBuildEnvironment(env: BuildEnvironment): boolean {
  if (env.EXPO_PUBLIC_E2E_MODE === 'true') return false;

  const profile = env.EAS_BUILD_PROFILE?.trim();
  if (profile) return isProductionProfile(profile);

  const appEnv = env.EXPO_PUBLIC_APP_ENV?.trim() || env.APP_ENV?.trim();
  if (appEnv) return isProductionProfile(appEnv);

  return (env.NODE_ENV?.trim().toLowerCase() ?? '') === 'production';
}

function normalizeRpcUrl(value: string): string {
  const trimmed = value.trim();
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      throw new Error('unsupported protocol');
    }
    return trimmed;
  } catch {
    throw new Error(
      `Invalid EXPO_PUBLIC_STELLAR_RPC_URL "${value}". Use a valid http(s) URL.`,
    );
  }
}

function productionTestnetError(detail: string): Error {
  return new Error(
    `Refusing testnet Stellar settings in a production build: ${detail}. ` +
      "Set EXPO_PUBLIC_STELLAR_NETWORK=public and remove any testnet EXPO_PUBLIC_STELLAR_RPC_URL override.",
  );
}

export function resolveStellarConfig(input: StellarConfigInput): StellarConfig {
  const production = input.production === true;
  const rawNetwork = input.network?.trim() ?? '';

  let preset: (typeof STELLAR_NETWORKS)[keyof typeof STELLAR_NETWORKS] | null = null;
  let network: StellarNetworkName;
  let passphrase: string;

  if (!rawNetwork) {
    if (production) {
      throw new Error(
        "EXPO_PUBLIC_STELLAR_NETWORK is not set. Production builds must explicitly use 'public' and must not fall back to testnet.",
      );
    }
    preset = STELLAR_NETWORKS.testnet;
    network = 'testnet';
    passphrase = preset.passphrase;
  } else {
    const lowerNetwork = rawNetwork.toLowerCase();

    if (lowerNetwork === 'public' || rawNetwork === STELLAR_NETWORKS.public.passphrase) {
      preset = STELLAR_NETWORKS.public;
      network = 'public';
      passphrase = preset.passphrase;
    } else if (
      lowerNetwork === 'testnet' ||
      rawNetwork === STELLAR_NETWORKS.testnet.passphrase ||
      TESTNET_PASSPHRASE_PATTERN.test(rawNetwork)
    ) {
      if (production) {
        throw productionTestnetError(
          `EXPO_PUBLIC_STELLAR_NETWORK resolved to testnet (${rawNetwork})`,
        );
      }
      preset = STELLAR_NETWORKS.testnet;
      network = 'testnet';
      passphrase = STELLAR_NETWORKS.testnet.passphrase;
    } else if (PUBLIC_PASSPHRASE_PATTERN.test(rawNetwork)) {
      preset = STELLAR_NETWORKS.public;
      network = 'public';
      passphrase = rawNetwork;
    } else {
      // A custom passphrase is accepted for private/standalone networks, but
      // a custom production network still needs an explicit RPC endpoint.
      network = 'custom';
      passphrase = rawNetwork;
    }
  }

  const configuredRpc = input.rpcUrl?.trim();
  let rpcUrl: string;

  if (configuredRpc) {
    rpcUrl = normalizeRpcUrl(configuredRpc);
  } else if (preset) {
    rpcUrl = preset.rpcUrl;
  } else if (production) {
    throw new Error(
      'A custom Stellar network requires EXPO_PUBLIC_STELLAR_RPC_URL in production builds.',
    );
  } else {
    rpcUrl = STELLAR_NETWORKS.testnet.rpcUrl;
  }

  if (preset?.name === 'public' && TESTNET_RPC_PATTERN.test(rpcUrl)) {
    throw new Error(
      `Stellar network is public, but EXPO_PUBLIC_STELLAR_RPC_URL points to a testnet endpoint (${rpcUrl}). Remove the stale testnet override.`,
    );
  }
  if (preset?.name === 'testnet' && PUBLIC_RPC_PATTERN.test(rpcUrl)) {
    throw new Error(
      `Stellar network is testnet, but EXPO_PUBLIC_STELLAR_RPC_URL points to a public endpoint (${rpcUrl}).`,
    );
  }
  if (production && TESTNET_RPC_PATTERN.test(rpcUrl)) {
    throw productionTestnetError(
      `EXPO_PUBLIC_STELLAR_RPC_URL points to testnet (${rpcUrl})`,
    );
  }

  return { network, passphrase, rpcUrl };
}
