import type { ExpoConfig } from 'expo/config';
import { assertProductionMobileEnvironment } from './src/constants/stellarNetwork';

// Issue #815: fail the production build if the resolved Stellar/API config
// would embed a testnet or otherwise insecure endpoint.
assertProductionMobileEnvironment(process.env);

// Fail the config evaluation for a production build before stale testnet
// settings can be baked into the native project or JS bundle. Preview,
// development and E2E builds keep their testnet defaults. Keep these checks
// inline: Expo evaluates this file without transpiling imported TypeScript.
const isProductionProfile = (value: string | undefined): boolean => {
  const normalized = value?.trim().toLowerCase() ?? '';
  return (
    normalized === 'production' ||
    normalized === 'prod' ||
    normalized.startsWith('production-')
  );
};

const buildEnvironment = {
  profile: process.env.EAS_BUILD_PROFILE,
  nodeEnv: process.env.NODE_ENV,
  appEnv: process.env.EXPO_PUBLIC_APP_ENV || process.env.APP_ENV,
  e2e: process.env.EXPO_PUBLIC_E2E_MODE === 'true',
};

const isProductionBuild = !buildEnvironment.e2e && (
  buildEnvironment.profile
    ? isProductionProfile(buildEnvironment.profile)
    : buildEnvironment.appEnv
      ? isProductionProfile(buildEnvironment.appEnv)
      : (buildEnvironment.nodeEnv?.trim().toLowerCase() === 'production')
);

if (isProductionBuild) {
  const network = process.env.EXPO_PUBLIC_STELLAR_NETWORK?.trim() ?? '';
  const rpcUrl = process.env.EXPO_PUBLIC_STELLAR_RPC_URL?.trim() ?? '';
  const publicPassphrase =
    network === 'Public Global Stellar Network ; September 2015';
  const testnetPassphrase = /testnet|test sdf/i.test(network);

  if (!network) {
    throw new Error(
      "EXPO_PUBLIC_STELLAR_NETWORK is not set. Production builds must explicitly use 'public' and must not fall back to testnet.",
    );
  }
  if (network.toLowerCase() === 'testnet' || testnetPassphrase) {
    throw new Error(
      `Refusing testnet Stellar settings in a production build: EXPO_PUBLIC_STELLAR_NETWORK resolved to testnet (${network}). Set EXPO_PUBLIC_STELLAR_NETWORK=public and remove any testnet EXPO_PUBLIC_STELLAR_RPC_URL override.`,
    );
  }
  if (rpcUrl) {
    let parsed: URL;
    try {
      parsed = new URL(rpcUrl);
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
        throw new Error('unsupported protocol');
      }
    } catch {
      throw new Error(
        `Invalid EXPO_PUBLIC_STELLAR_RPC_URL "${rpcUrl}". Use a valid http(s) URL.`,
      );
    }
    if (/(^|[./-])testnet([./-]|$)|soroban-testnet|horizon-testnet/i.test(rpcUrl)) {
      throw new Error(
        `Refusing testnet Stellar settings in a production build: EXPO_PUBLIC_STELLAR_RPC_URL points to testnet (${rpcUrl}). Remove the stale testnet override.`,
      );
    }
  }
  if (network.toLowerCase() !== 'public' && !publicPassphrase && !rpcUrl) {
    throw new Error(
      'A custom Stellar network requires EXPO_PUBLIC_STELLAR_RPC_URL in production builds.',
    );
  }
}

// Deep-link scheme + universal/app-link hosts. Keep in step with
// src/constants/links.ts and frontend/public/.well-known/* (issue #261).
const APP_SCHEME = 'amanavault';
const LINK_HOSTS = ['amanavault.app', 'www.amanavault.app'];

// Complete dynamic Expo config — `expo/config` in SDK 52 does not export
// `getDefaultConfig`, so every field is stated here explicitly (superset of
// the values previously mirrored in app.json).
const config: ExpoConfig = {
  name: 'Amana',
  slug: 'amana-mobile',
  version: '0.1.0',
  scheme: APP_SCHEME,
  orientation: 'portrait',
  icon: './assets/icon.png',
  userInterfaceStyle: 'light',
  newArchEnabled: true,
  entryPoint: './src/index.tsx',
  ios: {
    supportsTabletMode: true,
    bundleIdentifier: 'com.amana.mobile',
    scheme: APP_SCHEME,
    associatedDomains: LINK_HOSTS.map((h) => `applinks:${h}`),
    infoPlist: {
      NSCameraUsageDescription:
        'Amana uses the camera to capture photo or video proof of delivery for a trade.',
      NSMicrophoneUsageDescription:
        'Amana uses the microphone to record proof-of-delivery video for a trade.',
      NSPhotoLibraryUsageDescription:
        'Amana uses your photo library to attach proof-of-delivery evidence for a trade.',
    },
  },
  android: {
    package: 'com.amana.mobile',
    scheme: APP_SCHEME,
    adaptiveIcon: {
      foregroundImage: './assets/adaptive-icon.png',
      backgroundColor: '#ffffff',
    },
    permissions: [
      'android.permission.ACCESS_COARSE_LOCATION',
      'android.permission.CAMERA',
      'android.permission.RECORD_AUDIO',
    ],
    intentFilters: [
      {
        action: 'VIEW',
        autoVerify: true,
        data: LINK_HOSTS.flatMap((host) => [
          { scheme: 'https', host, pathPrefix: '/trades' },
          { scheme: 'https', host, pathPrefix: '/disputes' },
        ]),
        category: ['BROWSABLE', 'DEFAULT'],
      },
      {
        action: 'VIEW',
        data: [{ scheme: APP_SCHEME }],
        category: ['BROWSABLE', 'DEFAULT'],
      },
    ],
    permissions: ['android.permission.ACCESS_COARSE_LOCATION'],
  },
  web: {
    favicon: './assets/favicon.png',
  },
  plugins: [
    'expo-secure-store',
    [
      'expo-image-picker',
      {
        photosPermission:
          'Amana uses your photo library to attach proof-of-delivery evidence for a trade.',
        cameraPermission:
          'Amana uses the camera to capture photo or video proof of delivery for a trade.',
        microphonePermission:
          'Amana uses the microphone to record proof-of-delivery video for a trade.',
      },
    ],
  ],
};

export default config;
