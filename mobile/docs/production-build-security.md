# Production mobile network policy (#815)

Production mobile builds must never embed testnet endpoints. The policy lives
in `src/constants/stellarNetwork.ts` and is applied in two places:

1. `app.config.ts` validates production build configuration before Expo
   produces an app config or bundle.
2. `src/constants/stellar.ts` resolves the runtime Stellar passphrase and
   Soroban RPC using the same fail-closed policy.

## How a production build is detected

Any of these signals marks the build as production:

- `NODE_ENV=production`
- `EAS_BUILD_PROFILE=production` (or `prod`)
- `APP_ENV=production` or `EXPO_PUBLIC_APP_ENV=production`
- React Native `__DEV__ === false`

## Requirements for production builds

Production builds fail before bundling when any of these conditions hold:

- `EXPO_PUBLIC_STELLAR_NETWORK` is missing, `testnet`, the testnet passphrase,
  or any value other than `public` / the public Stellar passphrase.
- `EXPO_PUBLIC_STELLAR_RPC_URL` contains `testnet` (host or path), uses plain
  HTTP, contains credentials, points to localhost/private address space, or is
  not a valid absolute URL.
- `EXPO_PUBLIC_API_URL` (when set) contains `testnet`, uses plain HTTP,
  contains credentials, points to localhost/private address space, or is not a
  valid absolute URL.

When `EXPO_PUBLIC_STELLAR_RPC_URL` is unset, production resolves to
`https://mainnet.sorobanrpc.com`. Development builds keep the `testnet`
default for local work.

## Operations

- Configure production EAS environments with at least:
  `EXPO_PUBLIC_STELLAR_NETWORK=public` and a public `EXPO_PUBLIC_API_URL`.
- Error messages name the invalid variable but never echo its value, so a
  secret or passphrase cannot appear in build logs.
- Existing development/preview builds are unaffected.
- Regression tests live in `src/constants/stellarNetwork.test.ts`.
