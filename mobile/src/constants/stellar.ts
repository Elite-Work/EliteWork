/* global __DEV__ */
import { resolveStellarConfig } from './stellarConfig';

/**
 * Stellar network configuration used when signing and submitting
 * transactions from the mobile app.
 *
 * `EXPO_PUBLIC_STELLAR_NETWORK` accepts the friendly names already used in
 * `.env.example` (`testnet` | `public`). A full network passphrase is also
 * accepted so the value stays interchangeable with the web frontend, which
 * reads the passphrase from the same variable name.
 *
 * Release bundles (where `__DEV__` is false) fail fast if the environment is
 * missing or still points at testnet. This is a second guard behind the
 * production-build validation in `app.config.ts`.
 */
const isProductionRuntime =
  typeof __DEV__ !== 'undefined' &&
  __DEV__ === false &&
  process.env.EXPO_PUBLIC_E2E_MODE !== 'true';

const resolved = resolveStellarConfig({
  network: process.env.EXPO_PUBLIC_STELLAR_NETWORK,
  rpcUrl: process.env.EXPO_PUBLIC_STELLAR_RPC_URL,
  production: isProductionRuntime,
});

/** Network selected by the validated environment. */
export const STELLAR_NETWORK = resolved.network;

/** Network passphrase the wallet must sign against. */
export const STELLAR_NETWORK_PASSPHRASE: string = resolved.passphrase;

/**
 * Soroban RPC endpoint that receives the signed transaction. Override with
 * `EXPO_PUBLIC_STELLAR_RPC_URL` (e.g. a private/paid RPC provider).
 */
export const STELLAR_RPC_URL: string = resolved.rpcUrl;
