/**
 * Trade-Create Smoke E2E — Amana Mobile (Issue #448)
 *
 * A fast, focused smoke test that validates the critical happy-path of the
 * three-step trade creation flow:
 *
 *   Step 1 → fill commodity / quantity / price / seller address
 *   Step 2 → accept default negotiation settings
 *   Step 3 → review and submit
 *
 * This file intentionally tests only the success path and the most
 * important failure guard (disabled Continue button on empty form).  For
 * edge-case coverage (draft persistence, full validation matrix, step
 * indicator, accessibility) see the full `trade-creation.e2e.ts` suite.
 *
 * Runs against the Expo dev-client build on Android emulator / iOS
 * simulator. The mock server must be started before the suite
 * (`globalSetup` in `jest.config.js` calls `startMockServer`).
 */

import { device, element, by, expect as detoxExpect, waitFor } from 'detox';
import { mockAuthLaunchArgs, MOCK_SELLER_ADDRESS } from './helpers/auth';
import { startMockServer, stopMockServer, resetTradeState } from './helpers/mockServer';
import { inputByPlaceholder } from './helpers/selectors';

/** Generous timeout for emulator cold-start. */
const TIMEOUT = 20_000;

// ---------------------------------------------------------------------------
// Suite lifecycle
// ---------------------------------------------------------------------------

beforeAll(async () => {
  await startMockServer();

  await device.launchApp({
    newInstance: true,
    launchArgs: {
      ...mockAuthLaunchArgs(),
      E2E_API_BASE_URL: 'http://localhost:4001',
    },
    permissions: { notifications: 'YES' },
  });
});

afterEach(async () => {
  resetTradeState();
  await device.launchApp({
    newInstance: true,
    launchArgs: {
      ...mockAuthLaunchArgs(),
      E2E_API_BASE_URL: 'http://localhost:4001',
    },
  });
});

afterAll(async () => {
  await device.terminateApp();
  await stopMockServer();
});

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** Navigate from TradeList to the CreateTrade screen. */
async function openCreateTrade(): Promise<void> {
  await waitFor(element(by.text('🌾 Trades')))
    .toBeVisible()
    .withTimeout(TIMEOUT);
  await element(by.text('+ New')).tap();
  await waitFor(element(by.text('Create Trade')))
    .toBeVisible()
    .withTimeout(TIMEOUT);
  await waitFor(element(by.text('Step 1: Details')))
    .toBeVisible()
    .withTimeout(TIMEOUT);
}

/** Fill all required fields on Step 1 and advance to Step 2. */
async function fillStep1AndContinue(): Promise<void> {
  await element(by.text('Maize')).tap();
  await element(inputByPlaceholder('e.g. 500')).replaceText('1000');
  await element(inputByPlaceholder('e.g. 450')).replaceText('500');
  await element(inputByPlaceholder('G...')).replaceText(MOCK_SELLER_ADDRESS);
  await element(by.text('Continue')).tap();
  await waitFor(element(by.text('Step 2: Negotiation')))
    .toBeVisible()
    .withTimeout(TIMEOUT);
}

/** Accept default negotiation settings and advance to Step 3. */
async function advanceToReview(): Promise<void> {
  await element(by.text('Review')).tap();
  await waitFor(element(by.text('Step 3: Review & Submit')))
    .toBeVisible()
    .withTimeout(TIMEOUT);
}

// ---------------------------------------------------------------------------
// Smoke tests
// ---------------------------------------------------------------------------

describe('Trade-create smoke — navigation', () => {
  it('opens CreateTrade from TradeList via the "+ New" button', async () => {
    await openCreateTrade();

    // Step indicator starts on Step 1.
    await detoxExpect(element(by.text('Step 1: Details'))).toBeVisible();
  });

  it('shows the Back button and returns to TradeList on press', async () => {
    await openCreateTrade();

    await element(by.text('← Back')).tap();

    await waitFor(element(by.text('🌾 Trades')))
      .toBeVisible()
      .withTimeout(TIMEOUT);
  });
});

describe('Trade-create smoke — Step 1: Details', () => {
  beforeEach(async () => {
    await openCreateTrade();
  });

  it('disables Continue when the form is empty', async () => {
    const attrs = await element(by.id('trade-continue-button')).getAttributes();
    expect((attrs as { enabled: boolean }).enabled).toBe(false);
  });

  it('enables Continue after all required fields are filled', async () => {
    await element(by.text('Maize')).tap();
    await element(inputByPlaceholder('e.g. 500')).replaceText('1000');
    await element(inputByPlaceholder('e.g. 450')).replaceText('500');
    await element(inputByPlaceholder('G...')).replaceText(MOCK_SELLER_ADDRESS);

    const attrs = await element(by.id('trade-continue-button')).getAttributes();
    expect((attrs as { enabled: boolean }).enabled).toBe(true);
  });

  it('shows estimated total once quantity and price are entered', async () => {
    await element(by.text('Maize')).tap();
    await element(inputByPlaceholder('e.g. 500')).replaceText('1000');
    await element(inputByPlaceholder('e.g. 450')).replaceText('500');

    await waitFor(element(by.text('NGN 500,000')))
      .toBeVisible()
      .withTimeout(TIMEOUT);
  });

  it('advances to Step 2 when all required fields are valid', async () => {
    await fillStep1AndContinue();
    // Verified inside fillStep1AndContinue.
  });
});

describe('Trade-create smoke — Step 2: Negotiation', () => {
  beforeEach(async () => {
    await openCreateTrade();
    await fillStep1AndContinue();
  });

  it('shows the default 50/50 loss ratio', async () => {
    await waitFor(element(by.text('Loss Ratio: Buyer 50% / Seller 50%')))
      .toBeVisible()
      .withTimeout(TIMEOUT);
  });

  it('shows the platform fee note', async () => {
    await waitFor(
      element(by.text('Funds will be locked as cNGN. The 1% platform fee is deducted on settlement.')),
    )
      .toBeVisible()
      .withTimeout(TIMEOUT);
  });

  it('advances to Step 3 when Review is tapped', async () => {
    await advanceToReview();
    // Verified inside advanceToReview.
  });

  it('navigates back to Step 1 when Back is tapped', async () => {
    await element(by.text('Back')).tap();
    await waitFor(element(by.text('Step 1: Details')))
      .toBeVisible()
      .withTimeout(TIMEOUT);
  });
});

describe('Trade-create smoke — Step 3: Review & Submit', () => {
  beforeEach(async () => {
    await openCreateTrade();
    await fillStep1AndContinue();
    await advanceToReview();
  });

  it('displays the entered trade details in the review card', async () => {
    // Commodity
    await waitFor(element(by.text('Maize'))).toBeVisible().withTimeout(TIMEOUT);
    // Quantity
    await waitFor(element(by.text('1000 kg'))).toBeVisible().withTimeout(TIMEOUT);
    // Total value
    await waitFor(element(by.text('NGN 500,000'))).toBeVisible().withTimeout(TIMEOUT);
    // Seller address
    await waitFor(element(by.text(MOCK_SELLER_ADDRESS)))
      .toBeVisible()
      .withTimeout(TIMEOUT);
    // Loss ratio
    await waitFor(element(by.text('Buyer 50% / Seller 50%')))
      .toBeVisible()
      .withTimeout(TIMEOUT);
  });

  it('shows the authorization note', async () => {
    await waitFor(
      element(by.text('By submitting, you authorize a Stellar transaction to create an escrow trade.')),
    )
      .toBeVisible()
      .withTimeout(TIMEOUT);
  });

  it('submits the trade and navigates to TradeDetail on success', async () => {
    await element(by.text('Create Trade')).tap();

    // Success alert
    await waitFor(element(by.text('Trade Created')))
      .toBeVisible()
      .withTimeout(TIMEOUT);

    // Alert contains the mock trade ID
    await waitFor(element(by.text(/TRD-E2E/)))
      .toBeVisible()
      .withTimeout(TIMEOUT);

    await element(by.text('OK')).tap();

    // Lands on TradeDetail after dismissing the alert
    await waitFor(element(by.text('Trade Detail')))
      .toBeVisible()
      .withTimeout(TIMEOUT);
  });

  it('navigates back to Step 2 when Back is tapped', async () => {
    await element(by.text('Back')).tap();
    await waitFor(element(by.text('Step 2: Negotiation')))
      .toBeVisible()
      .withTimeout(TIMEOUT);
  });
});
