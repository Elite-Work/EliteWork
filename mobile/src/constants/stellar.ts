/* global __DEV__ */
import { resolveStellarConfig } from './stellarConfig';

/**
 * Stellar network configuration used when signing and submitting
 * transactions from the mobile app.
 *
 * `EXPO_PUBLIC_STELLAR_NETWORK` accepts `public` or a full network passphrase.
 * `testnet` is the development default only. Production builds fail closed
 * (see `stellarNetwork.ts`, issue #815) instead of silently embedding testnet
 * endpoints.
 */
import { isProductionMobileBuild, resolveStellarNetworkConfig } from './stellarNetwork';

declare const __DEV__: boolean | undefined;

const isDev = typeof __DEV__ === 'boolean' ? __DEV__ : undefined;

export const STELLAR_NETWORK_CONFIG = resolveStellarNetworkConfig(process.env, {
  isDev,
});

/** Network passphrase the wallet must sign against. */
export const STELLAR_NETWORK_PASSPHRASE: string = STELLAR_NETWORK_CONFIG.passphrase;

/**
 * Soroban RPC endpoint that receives the signed transaction. Override with
 * `EXPO_PUBLIC_STELLAR_RPC_URL` (e.g. a private/paid RPC provider).
 */
export const STELLAR_RPC_URL: string = STELLAR_NETWORK_CONFIG.rpcUrl;

export const STELLAR_NETWORK_NAME = STELLAR_NETWORK_CONFIG.network;

export { isProductionMobileBuild };
