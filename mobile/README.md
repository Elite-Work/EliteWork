# 🌾 Amana Mobile

This folder contains the official React Native mobile client for **Amana**, a decentralized escrow protocol designed to secure agricultural trade across different regions.

Amana eliminates the "Trust Gap" between buyers and sellers using Soroban Smart Contracts on the Stellar network, ensuring fair trade even when parties are hundreds of miles apart.

## About Amana

**Amana** provides a programmable safety net for regional commodity trading:

- **Smart Escrow**: Secure funds holding using cNGN/stablecoins on the Stellar network
- **Dynamic Loss Sharing**: Negotiable risk-sharing ratios (e.g., 50/50, 70/30) for handling transit accidents
- **Proof-of-Delivery (PoD)**: Mandatory video-based verification involving buyer and driver
- **Automated Settlement**: Flat 1% platform fee deducted upon successful trade completion
- **Volatility Protection**: Stellar Path Payments allow users to pay in local currency (NGN) while locking value in cNGN

## Mobile Features

- Wallet-based authentication via Stellar Freighter
- Secure token storage on device
- Offline-aware state management
- Mediator dispute resolution

## Offline handling

Admin operations (stream clawback, lock, terminate) are guarded against
accidental submission when the mobile device is offline.

- **Detection** — built on `@react-native-community/netinfo`. The custom
  hook at `src/hooks/useNetworkStatus.ts` exposes a simple
  `{ isOffline: boolean }` derived from `isInternetReachable` and
  `isConnected`, so the admin screen reacts the moment connectivity is
  lost or restored.
- **Admin UX** — `src/screens/AdminStreamsOverviewScreen.tsx` renders an
  `OfflineBanner` (see `src/components/OfflineBanner.tsx`) at the top of
  the list and disables the **Clawback**, **Lock**, and **Terminate**
  buttons. Disabled buttons carry `accessibilityState={{ disabled: true }}`
  for screen-reader users and drop taps natively, so no submission is
  attempted while offline.
- **Why a hook wrapper** — the hook hides the full `useNetInfo` state,
  which keeps unit tests trivial: mock
  `src/hooks/useNetworkStatus.ts` with one function returning the
  desired `isOffline` value.
- **Caching** — for read-only screens the existing `offlineService`
  (`src/services/offline.service.ts`) already serves cached trades
  from SQLite while offline. Write paths (such as admin actions) are
  intentionally *not* queued and must wait until the device is back
  online.
- **Cached trade details** — `tradeStore.fetchTrade()` saves each fresh
  trade detail to SQLite. If the first load fails and a saved copy exists,
  `TradeDetailScreen` renders that copy with `CachedTradeBanner`. While
  offline the banner explains that saved details are shown. After NetInfo
  reports reconnection, the banner changes to **“Saved trade details need
  refresh”** and exposes a **Refresh** button. The banner stays visible
  until a live fetch succeeds.

## Evidence capture safety

Before opening the capture prompt, `EvidenceCaptureScreen` checks free
space with `expo-file-system` through
`src/services/storage.service.ts`.

- **Video** needs at least **100 MB** free; **photo** needs at least
  **20 MB** free.
- When free space is below the threshold, the screen shows a **Not enough
  storage** alert with the required and available amounts, and does not
  open capture.
- If the device cannot report free space, the screen shows a **Storage
  check failed** warning. The user can cancel or choose **Continue
  anyway**.

## Enlarged text

Evidence capture, trade detail/dispute initiation, and dispute detail
support OS font scaling. `src/hooks/useLargeTextLayout.ts` detects a font
scale of `1.3` or higher. At large text sizes:

- Headers and two-column rows stack vertically.
- Media selectors and dispute-modal actions stack instead of sharing a row.
- Dispute detail and the dispute modal scroll vertically.
- Text stays uncapped (`allowFontScaling` remains enabled) and buttons keep
  at least a 44-point touch target.

### Tests

```bash
cd mobile
pnpm test
```

`AdminStreamsOverviewScreen.test.tsx` includes offline scenarios that
assert the banner is shown and that admin submit buttons are disabled
when `useNetworkStatus()` reports `isOffline: true`.

## Trade drafts

Partially completed **Create Trade** forms are saved automatically so they
survive app restarts and are restored when the screen opens again.

- **Encrypted storage** — drafts are stored with `expo-secure-store`
  (`src/utils/tradeDraft.ts`) under the SecureStore-safe key
  `amana_trade_draft`. New drafts are never written to plain
  `AsyncStorage`.
- **Legacy migration** — a draft left by an older build under
  `amana:draft-trade` in plain `AsyncStorage` is moved to SecureStore on first
  load and the plaintext copy is deleted. If the migration write fails, the
  draft is still restored for that session and the legacy copy is kept for a
  later attempt.
- **Validation** — stored JSON is parsed defensively. Corrupt JSON, non-object
  data, or a step outside `0..2` is ignored and removed. Drafts larger than
  the 2048-byte SecureStore value limit are rejected rather than saved.
- **Best effort** — if secure storage is unavailable, the form keeps working
  and saving returns `false`; the failure is not fatal to the user.
- **Form sanitisation** — `sanitizeDraftData` keeps only valid field types,
  known commodities/units, and loss ratios that add up to 100%. Invalid fields
  fall back to the screen defaults.
- **Clearing** — the draft is cleared only after a trade is created
  successfully. A failed submit keeps the draft so the user can retry.

Tests: `src/utils/tradeDraft.test.ts` and `src/screens/CreateTradeScreen.test.tsx`.

## Proof-of-delivery capture permissions

`EvidenceCaptureScreen` uses `expo-image-picker` to capture photo or video
proof of delivery (`src/services/cameraCapture.service.ts`).

- **Permission flow** — camera permission is checked first, then requested only
  if needed. Results map to `granted`, `denied` (can prompt again), or
  `blocked` (must be changed in device Settings).
- **Fallback UI** — when camera permission is denied or blocked, the screen
  shows an explicit fallback card instead of failing silently:
  - **Allow Camera Access** re-prompts when the OS still allows it.
  - **Choose from Library** picks an existing photo or video through the media
    library permission flow, then follows the same upload path.
  - **Open Settings** opens the device app settings (useful when `blocked`).
- **Other failures** — a cancelled picker leaves the current state unchanged.
  Missing assets or picker errors show an alert banner with **Try Again** and
  **Choose from Library** actions. Library permission denial shows its own
  fallback state.
- **Config** — camera, microphone, and photo-library usage descriptions and
  Android permissions are declared in `app.json` and `app.config.ts`, along
  with the `expo-image-picker` config plugin.

Tests: `src/services/__tests__/cameraCapture.service.test.ts` and
`src/screens/EvidenceCaptureScreen.test.tsx`.

## Tech Stack

- **Framework**: React Native with Expo
- **Language**: TypeScript
- **Navigation**: React Navigation (stack-based)
- **State Management**: Zustand for lightweight store management
- **Wallet**: Stellar Freighter integration
- **Notifications**: Expo Push Notifications / Firebase Cloud Messaging
- **Secure Storage**: Expo Secure Store for token persistence
- **Code Quality**: ESLint, Prettier, TypeScript strict mode

## Getting Started

### Prerequisites

- Node.js 20+ / npm or yarn
- Expo CLI: `npm install -g expo-cli`
- iOS Simulator (on macOS) or Android Emulator

### Install dependencies

```bash
cd mobile
npm install
```

### Environment

Copy the example env file:

```bash
cp .env.example .env.local
```

Configure for your environment:

- `EXPO_PUBLIC_API_URL` – backend API endpoint (default: http://localhost:4000)
- `EXPO_PUBLIC_API_VERSION_PREFIX` – API version prefix (default: `/api/v1`). Leave as-is
  to use the versioned backend lane; set empty to fall back to legacy aliases (deprecated).
  Admin and health endpoints are never versioned.
- `EXPO_PUBLIC_STELLAR_NETWORK` – testnet or public network
- `EXPO_PUBLIC_STELLAR_RPC_URL` – optional Soroban RPC used to submit signed transactions
  (defaults to the public RPC for the selected network)
- `EXPO_PUBLIC_PUSH_PROVIDER` – expo or firebase

### Production Stellar configuration

Development and E2E builds default to testnet. Production builds must set
the public network explicitly:

```bash
EXPO_PUBLIC_STELLAR_NETWORK=public
```

`app.config.ts` treats `EAS_BUILD_PROFILE=production` (or a production
`NODE_ENV` when no EAS profile is set) as a production build. It rejects a
missing network, `testnet`, the testnet passphrase, any testnet RPC URL,
and invalid RPC URLs before Expo can write native projects or a bundle.
Preview and development EAS profiles can still use testnet for staging.

As a second guard, `src/constants/stellar.ts` repeats the same check in a
release bundle (`__DEV__ === false`) and fails fast instead of silently
signing with testnet settings. `EXPO_PUBLIC_E2E_MODE=true` opts out for
Detox builds.

### Run in development

```bash
npm start
```

Then select:

- `i` for iOS Simulator
- `a` for Android Emulator
- `w` for web (requires `expo-web`)

### Build for production

```bash
npm run build
```

Production builds fail closed if the Stellar network, RPC URL, or API URL
would embed a testnet or insecure endpoint. Set
`EXPO_PUBLIC_STELLAR_NETWORK=public` and a public `EXPO_PUBLIC_API_URL` in the
production build environment. See
[docs/production-build-security.md](docs/production-build-security.md).

### Type check

```bash
npm run type-check
```

### Lint

```bash
npm run lint
```

## Project structure

- `src/api/` – API client and service methods, plus admin error mapping ([docs/admin-errors.md](docs/admin-errors.md))
- `src/components/` – Shared UI components (e.g. `AdminErrorBanner`)
- `src/stores/` – Zustand state management
- `src/screens/` – Screen components
- `src/App.tsx` – Root app component
- `app.config.ts` – Expo configuration

## Admin error handling

Backend admin endpoints can return rich error payloads. The mobile app wraps
every Axios error in a typed `AdminApiError`, maps the backend `code` to a
user-friendly view (title / action), and renders it through a single
`AdminErrorBanner` component. 403s and network failures are handled with
the same component (sign-out / retry respectively). All four mobile admin
screens (`AdminStreamsOverview`, `AdminTradesBatch`, `AdminContract`,
`AdminFeatures`) use the same error pattern.

See [`docs/admin-errors.md`](docs/admin-errors.md) for the full code → action
table, the per-screen error-slot model, and how to add a new error code.

## Backend integration

This mobile client integrates with the Amana backend API described in the monorepo documentation.

## Notes

- The mobile app uses the same backend authentication and trade services as the web application.
- Payloads are optimized for low-bandwidth mobile environments.
- Secure token storage prevents credentials from being logged or exposed.
