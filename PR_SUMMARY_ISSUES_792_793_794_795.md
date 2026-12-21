# fix(mobile): refresh cached trade banner, storage warning, enlarged text, and production Stellar guard

Closes #792
Closes #793
Closes #794
Closes #795

## Summary

This PR resolves four mobile issues in one reviewable change. It preserves existing behavior outside those workflows, adds deterministic unit tests for success/failure/boundary cases, and updates the related mobile docs.

| Issue | Area | Change |
| --- | --- | --- |
| #792 | offline cache | Cache trade details, fall back to saved details when the first load fails, and show when saved details need a refresh after reconnection |
| #793 | evidence capture | Check free device storage before capture and warn or block when space is insufficient |
| #794 | accessibility | Support enlarged system text across evidence capture, trade detail/dispute initiation, and dispute detail |
| #795 | build safety | Reject stale or missing testnet settings in production Expo builds, with a second runtime guard |

---

## #792 — Show when cached trade details need refresh after reconnection

### Data layer

- `mobile/src/stores/tradeStore.ts`
  - Added `currentTradeIsCached` to the trade store.
  - `fetchTrade()` now writes successful trade details to the existing SQLite cache through `offlineService.cacheTradeDetail()` on a best-effort basis. Cache write errors never fail a live fetch.
  - When a non-silent fetch fails and no live trade with the same id is already loaded, the store checks `offlineService.getCachedTradeDetail(tradeId)`.
  - If a cached copy exists, it becomes `currentTrade` with `currentTradeIsCached: true`, `errorView: null`, and `isLoading: false`.
  - If no cached copy exists, or the cache read throws, the existing load error path is preserved.
  - Silent post-action refreshes and mutation error-slot behavior are unchanged.
  - Successful `confirmDelivery` and `initiateDispute` responses clear the cached flag and refresh the cache.

### UI layer

- New `mobile/src/components/CachedTradeBanner.tsx`
  - While offline: shows **“Offline — showing saved trade details”** with an explanation that reconnecting loads fresh data. No refresh button is shown because the action cannot succeed yet.
  - After reconnection: switches to **“Saved trade details need refresh”** with a **Refresh** button.
  - While refreshing: disables the button, exposes busy/disabled accessibility state, and shows **“Refreshing…”**.
  - Uses `accessibilityRole="alert"` and `accessibilityLiveRegion="polite"`.
- `mobile/src/screens/TradeDetailScreen.tsx`
  - Reads `useNetworkStatus()` and renders `CachedTradeBanner` whenever `currentTradeIsCached` is true.
  - NetInfo changing from offline to online updates the banner copy to the needs-refresh state without hiding the fact that the data came from cache.
  - Pressing **Refresh** calls `fetchTrade(tradeId)`. The banner remains until a live fetch succeeds.
  - Existing load error and mutation error banners remain separate and unchanged.

### Tests

- `mobile/src/stores/tradeStore.test.ts`
  - Fresh fetch caches detail and clears the cached flag.
  - Failed first fetch falls back to cached detail and hides the load error.
  - Failed fetch with no cache keeps the existing network error.
  - Cache read failure keeps the existing network error.
  - Cache write failure does not break a successful fetch.
  - Failed silent refresh does not replace the live trade with cache.
- `mobile/src/components/CachedTradeBanner.test.tsx`
  - Offline state, reconnected needs-refresh state, callback, and busy state.
- `mobile/src/screens/TradeDetailScreen.test.tsx`
  - Offline saved-data banner, transition to needs-refresh after reconnection, refresh callback, loading state, and hiding after fresh data.

---

## #793 — Warn before evidence capture when device storage is insufficient

### Storage service

- New `mobile/src/services/storage.service.ts`
  - Reads free space through `expo-file-system` (`getFreeDiskStorageAsync`).
  - Thresholds: **100 MB** for video, **20 MB** for photo.
  - Returns explicit statuses: `sufficient`, `insufficient`, or `unknown`.
  - Exact boundary is sufficient (`freeBytes === requiredBytes`).
  - Non-finite, negative, or rejected probe results return `unknown` with an error reason.
  - Includes a pure `formatStorageBytes()` helper for clear MB/GB messages.
- Added `expo-file-system` (`~18.0.12`) to `mobile/package.json` and updated `mobile/pnpm-lock.yaml`.

### Evidence capture UI

- `mobile/src/screens/EvidenceCaptureScreen.tsx`
  - Runs the storage check before opening the capture prompt.
  - On `insufficient`: shows **“Not enough storage”** with the media type, required free space, and current free space. Capture does not open.
  - On `unknown`: shows **“Storage check failed”** with **Cancel** and **Continue anyway**. Only **Continue anyway** opens the capture prompt.
  - While checking, exposes busy/disabled accessibility state and shows **“Checking free space…”**.
  - Existing upload, retake, reset, and error behavior is preserved.

### Tests

- `mobile/src/services/__tests__/storage.service.test.ts`
  - Video boundary at exactly 100 MB and one byte below.
  - Photo boundary at exactly 20 MB and one byte below.
  - Probe rejection, non-Error rejection, and invalid values (`NaN`, `Infinity`, negative).
  - Size formatting boundaries.
- `mobile/src/screens/EvidenceCaptureScreen.test.tsx`
  - Low-storage video warning with 100 MB requirement.
  - Low-storage photo warning with 20 MB requirement.
  - Exact 100 MB boundary opens capture.
  - Probe failure warning: **Continue anyway** opens capture; **Cancel** does not.
  - All existing capture, upload, retry, and error tests updated for the async pre-check.

---

## #794 — Support enlarged text across evidence and dispute workflows

### Shared hook

- New `mobile/src/hooks/useLargeTextLayout.ts`
  - Detects `fontScale >= 1.3` from `useWindowDimensions()`.
  - Normalizes missing, non-finite, zero, or negative scales to `1`.
  - Exposes `getLargeTextLayout()` and `normalizeFontScale()` for deterministic testing.

### Screens

- `mobile/src/screens/EvidenceCaptureScreen.tsx`
  - Header stacks vertically at large text; back button and title are no longer constrained by a fixed-width spacer.
  - Video/photo selector stacks vertically and each option becomes full width.
  - Guidance, capture labels, captured filenames, buttons, and success text wrap without line limits or font-scale caps.
  - Scroll container remains scrollable with adjusted spacing.
  - Buttons keep at least a 44-point target.
- `mobile/src/screens/DisputeDetailScreen.tsx`
  - Replaced the fixed centered container with a `ScrollView` that uses `flexGrow: 1`.
  - At large text, content top-aligns, padding reduces, and the reference/body text wrap without line limits.
  - Back button keeps a 44-point minimum height and centered label.
- `mobile/src/screens/TradeDetailScreen.tsx`
  - Header stacks at large text.
  - Info rows stack label/value vertically at large text.
  - Status amount/badge and commodity text wrap/center.
  - Dispute initiation modal is now a bounded (`maxHeight: 90%`) `ScrollView`.
  - Cancel/Submit actions stack vertically at large text and keep 44-point targets.

### Tests

- `mobile/src/hooks/useLargeTextLayout.test.ts`
  - Default scale, exact threshold, above threshold, invalid scale, and normalization.
- `mobile/src/screens/EvidenceCaptureScreen.test.tsx`
  - Header and media-selector stacking at font scale 2.
  - Scrollable layout and uncapped text for guidance and captured filename.
- `mobile/src/screens/DisputeDetailScreen.test.tsx`
  - Top-aligned scroll container, full-width card, and uncapped reference/body text at large text.
- `mobile/src/screens/TradeDetailScreen.test.tsx`
  - Stacked header, scrollable dispute modal, and stacked modal actions at large text.

---

## #795 — Prevent stale testnet settings from reaching a production build

### Shared validation

- New `mobile/src/constants/stellarConfig.ts`
  - `resolveStellarConfig()` resolves friendly network names (`testnet` / `public`) and full passphrases.
  - `isProductionBuildEnvironment()` detects production from:
    - `EAS_BUILD_PROFILE=production` / `prod` / `production-*`,
    - `EXPO_PUBLIC_APP_ENV` or `APP_ENV`,
    - `NODE_ENV=production` when no profile/app env is set.
  - `EXPO_PUBLIC_E2E_MODE=true` always opts out for Detox.
  - Production rejects:
    - missing `EXPO_PUBLIC_STELLAR_NETWORK` instead of falling back to testnet,
    - `testnet` or the testnet passphrase,
    - any testnet RPC URL, including a stale override when the network is `public`,
    - invalid/non-http(s) RPC URLs,
    - custom production networks without an explicit RPC URL.
  - Non-production keeps the existing testnet default.
  - Also rejects mismatched public-network + testnet-RPC and testnet-network + public-RPC pairs in every environment.

### Build-time and runtime guards

- `mobile/app.config.ts`
  - Evaluates the production guard before Expo writes native projects or bundles.
  - Inline logic is used because Expo evaluates `app.config.ts` without transpiling imported TypeScript.
  - Preview/development profiles remain able to use testnet for staging.
- `mobile/src/constants/stellar.ts`
  - Uses `resolveStellarConfig()` for the runtime passphrase, RPC URL, and network.
  - In release bundles (`__DEV__ === false`, excluding E2E mode), stale testnet or missing settings fail fast instead of signing against testnet.
  - Exports `STELLAR_NETWORK` alongside the existing `STELLAR_NETWORK_PASSPHRASE` and `STELLAR_RPC_URL`.
- `mobile/src/types/env.d.ts`
  - Adds `EXPO_PUBLIC_APP_ENV`, `APP_ENV`, `NODE_ENV`, `EAS_BUILD_PROFILE`, and `EXPO_PUBLIC_E2E_MODE`.

### Tests and verification

- `mobile/src/constants/stellarConfig.test.ts`
  - Dev default, explicit public/testnet, passphrase handling, custom RPC.
  - Production missing network, testnet name, testnet passphrase, stale testnet RPC, custom network without RPC.
  - Mismatched RPC/network in non-production.
  - Invalid URL forms and local HTTP RPC.
  - Production build-environment detection for EAS profiles, `NODE_ENV`, app env, and E2E opt-out.
- Verified Expo config evaluation directly:
  - `EAS_BUILD_PROFILE=production EXPO_PUBLIC_STELLAR_NETWORK=testnet pnpm exec expo config --type public` exits non-zero with the testnet refusal message.
  - `EAS_BUILD_PROFILE=production EXPO_PUBLIC_STELLAR_NETWORK=public pnpm exec expo config --type public` exits 0 and resolves the config.

---

## Documentation

- `mobile/README.md`
  - Documents cached trade detail refresh behavior.
  - Documents evidence storage thresholds and failure handling.
  - Documents enlarged-text behavior.
  - Documents production Stellar requirements, build-time rejection, runtime guard, and E2E opt-out.
- `mobile/src/screens/SCREENS.md`
  - Updates TradeDetail, EvidenceCapture, and DisputeDetail behavior for cached data, storage checks, and large text.
- `mobile/.env.example`
  - Documents that production builds must use `public` and must not keep a testnet RPC override.

## CI/test hygiene

Fixed small existing test typing/lint issues that blocked the mobile required gate:

- `mobile/src/components/AppOfflineBanner.test.tsx` — removed an unused React import, replaced a `require()` in a mock factory, and corrected a NetInfo mock return typing.
- `mobile/src/screens/AdminFeaturesScreen.test.tsx`
- `mobile/src/screens/AdminStreamsOverviewScreen.test.tsx`
- `mobile/src/screens/AdminTradesBatchScreen.test.tsx`
  - Replaced test-local `require('react-native')` with top-level `Linking` imports.
- `mobile/src/screens/WalletConnectScreen.tsx`
  - Show the "Biometrics are unavailable on this device" PIN message when hardware biometrics are unavailable instead of the failed-attempts copy. This fixes the existing `WalletConnectScreen` test that failed in the full suite.
- `mobile/src/screens/CreateTradeScreen.tsx` / `CreateTradeScreen.test.tsx`
  - Added a `trade-submit-button` testID and aligned test assertions with `accessibilityState.disabled` so the existing suite passes with the current React Native test renderer.
- `mobile/src/screens/VaultDashboard.test.tsx`
  - Updated the refresh test to also settle the mocked store loading state after the refetch resolves, matching real store behavior.

## Verification

```bash
cd mobile
pnpm type-check
pnpm lint
pnpm test
```

Focused suites covering this PR:

```bash
cd mobile
pnpm exec jest --runInBand --runTestsByPath \
  src/constants/stellarConfig.test.ts \
  src/services/__tests__/storage.service.test.ts \
  src/hooks/useLargeTextLayout.test.ts \
  src/components/CachedTradeBanner.test.tsx \
  src/stores/tradeStore.test.ts \
  src/stores/tradeStore.haptics.test.ts \
  src/screens/EvidenceCaptureScreen.test.tsx \
  src/screens/DisputeDetailScreen.test.tsx \
  src/screens/TradeDetailScreen.test.tsx
```

## Compatibility and risk

- No backend API, contract ABI, or storage envelope changes.
- SQLite writes for trade detail reuse the existing `trades` table and are best effort; a cache failure cannot block live data.
- Trade detail fallback only activates on a non-silent load failure when no live copy of that trade is loaded, preserving existing error and mutation-slot behavior.
- Storage checks fail open only after an explicit user confirmation; low-space checks block capture.
- Text scaling remains enabled; large-text changes are layout-only and activate at font scale 1.3.
- Production Stellar validation is intentionally strict for `public`/testnet settings; preview, development, and E2E builds keep the existing testnet behavior.
