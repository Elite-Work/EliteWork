import type { ExpoConfig } from 'expo/config';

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
