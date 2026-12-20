/**
 * Stellar network configuration policy for mobile builds (issue #815).
 *
 * Production builds must never embed testnet endpoints. Resolution is
 * fail-closed: a production build with a missing/unknown network, a testnet
 * passphrase/RPC/API URL, plain HTTP, credentials in a URL, or a localhost
 * endpoint throws before the bundle is created.
 */

export const TESTNET_PASSPHRASE = 'Test SDF Network ; September 2015';
export const PUBLIC_PASSPHRASE = 'Public Global Stellar Network ; September 2015';
export const TESTNET_RPC_URL = 'https://soroban-testnet.stellar.org';
export const PUBLIC_RPC_URL = 'https://mainnet.sorobanrpc.com';

export interface StellarEnvironment {
  EXPO_PUBLIC_STELLAR_NETWORK?: string;
  EXPO_PUBLIC_STELLAR_RPC_URL?: string;
  EXPO_PUBLIC_API_URL?: string;
  NODE_ENV?: string;
  EAS_BUILD_PROFILE?: string;
  EAS_BUILD?: string;
  APP_ENV?: string;
  EXPO_PUBLIC_APP_ENV?: string;
  [key: string]: string | undefined;
}

export interface ResolvedStellarNetwork {
  network: 'testnet' | 'public';
  passphrase: string;
  rpcUrl: string;
}

const PRODUCTION_PROFILES = new Set(['production', 'prod']);
const TESTNET_PATTERN = /testnet/i;
const LOCAL_HOST_PATTERN =
  /^(?:localhost|127\.\d+\.\d+\.\d+|0\.0\.0\.0|10\.\d+\.\d+\.\d+|192\.168\.\d+\.\d+|172\.(?:1[6-9]|2\d|3[01])\.\d+\.\d+|\[?::1\]?)$/i;

export function isProductionMobileBuild(
  env: StellarEnvironment,
  options: { isDev?: boolean } = {},
): boolean {
  const profile = (env.EAS_BUILD_PROFILE ?? '').trim().toLowerCase();
  if (PRODUCTION_PROFILES.has(profile)) return true;
  if ((env.NODE_ENV ?? '').trim().toLowerCase() === 'production') return true;
  if ((env.APP_ENV ?? '').trim().toLowerCase() === 'production') return true;
  if ((env.EXPO_PUBLIC_APP_ENV ?? '').trim().toLowerCase() === 'production') return true;
  if (options.isDev === false) return true;
  return false;
}

function validateEndpointUrl(raw: string, label: string, production: boolean): string {
  const value = raw.trim();
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(value)) {
    throw new Error(`${label} must be an absolute URL`);
  }
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    throw new Error(`${label} is not a valid URL`);
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new Error(`${label} must use http(s)`);
  }
  if (parsed.username !== '' || parsed.password !== '') {
    throw new Error(`${label} must not contain credentials`);
  }
  if (TESTNET_PATTERN.test(parsed.hostname) || TESTNET_PATTERN.test(parsed.pathname)) {
    throw new Error(`${label} must not point at a testnet endpoint`);
  }
  if (production) {
    if (parsed.protocol !== 'https:') {
      throw new Error(`${label} must use https in production builds`);
    }
    if (LOCAL_HOST_PATTERN.test(parsed.hostname)) {
      throw new Error(`${label} must not point at localhost or a private address in production builds`);
    }
    if (!parsed.hostname.includes('.')) {
      throw new Error(`${label} must use a public hostname in production builds`);
    }
  }
  return parsed.toString().replace(/\/$/, '');
}

export function resolveStellarNetworkConfig(
  env: StellarEnvironment,
  options: { isDev?: boolean } = {},
): ResolvedStellarNetwork {
  const production = isProductionMobileBuild(env, options);
  const configured = (env.EXPO_PUBLIC_STELLAR_NETWORK ?? '').trim();
  const rpcOverride = (env.EXPO_PUBLIC_STELLAR_RPC_URL ?? '').trim();

  if (production) {
    if (!configured) {
      throw new Error(
        'Production mobile build requires EXPO_PUBLIC_STELLAR_NETWORK=public (testnet default is disabled)',
      );
    }
    const isPublic =
      configured.toLowerCase() === 'public' || configured === PUBLIC_PASSPHRASE;
    if (!isPublic) {
      // Do not echo the configured value in the error: it could be a secret
      // passphrase or a misleading value.
      throw new Error(
        'Production mobile build rejects non-public EXPO_PUBLIC_STELLAR_NETWORK values',
      );
    }
    const rpcUrl = rpcOverride
      ? validateEndpointUrl(rpcOverride, 'EXPO_PUBLIC_STELLAR_RPC_URL', true)
      : PUBLIC_RPC_URL;
    const apiUrl = (env.EXPO_PUBLIC_API_URL ?? '').trim();
    if (apiUrl) {
      validateEndpointUrl(apiUrl, 'EXPO_PUBLIC_API_URL', true);
    }
    return {
      network: 'public',
      passphrase: PUBLIC_PASSPHRASE,
      rpcUrl,
    };
  }

  const network =
    configured.toLowerCase() === 'public' || configured === PUBLIC_PASSPHRASE
      ? 'public'
      : 'testnet';
  const preset =
    network === 'public'
      ? { passphrase: PUBLIC_PASSPHRASE, rpcUrl: PUBLIC_RPC_URL }
      : { passphrase: TESTNET_PASSPHRASE, rpcUrl: TESTNET_RPC_URL };
  const passphrase =
    configured === '' || configured === 'testnet' || configured === 'public'
      ? preset.passphrase
      : configured === TESTNET_PASSPHRASE
        ? TESTNET_PASSPHRASE
        : configured === PUBLIC_PASSPHRASE
          ? PUBLIC_PASSPHRASE
          : configured;
  const rpcUrl = rpcOverride || preset.rpcUrl;
  return { network, passphrase, rpcUrl };
}

/**
 * Called from `app.config.ts` so a production EAS/prebuild build fails before
 * anything is bundled or uploaded. Never includes env values in the error.
 */
export function assertProductionMobileEnvironment(
  env: StellarEnvironment,
  options: { isDev?: boolean } = {},
): void {
  if (!isProductionMobileBuild(env, options)) return;
  resolveStellarNetworkConfig(env, options);
}
