declare const process: {
  env: {
    EXPO_PUBLIC_API_URL?: string;
    EXPO_PUBLIC_API_VERSION_PREFIX?: string;
    EXPO_PUBLIC_ANALYTICS_ENABLED?: string;
    EXPO_PUBLIC_APP_ENV?: string;
    APP_ENV?: string;
    NODE_ENV?: string;
    EAS_BUILD_PROFILE?: string;
    EXPO_PUBLIC_E2E_MODE?: string;
    EXPO_PUBLIC_STELLAR_NETWORK?: string;
    EXPO_PUBLIC_STELLAR_RPC_URL?: string;
    EXPO_PUBLIC_PUSH_PROVIDER?: string;
    [key: string]: string | undefined;
  };
};
