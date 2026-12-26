import { expect, test, type Page } from '@playwright/test';

const WALLET_ADDRESS = 'GDNM7WSJ7VIUVK2TSZ2OQES5XR2663TZEIBFXRDT56B5IRLHERVWSXMU';
const CHALLENGE = 'sign-this-message';
const SIGNED_CHALLENGE = 'signed-message';

function testJwt(walletAddress: string) {
  const payload = {
    exp: Math.floor(Date.now() / 1000) + 60 * 60,
    walletAddress,
  };
  return [
    Buffer.from(JSON.stringify({ alg: 'none', typ: 'JWT' })).toString('base64url'),
    Buffer.from(JSON.stringify(payload)).toString('base64url'),
    'e2e',
  ].join('.');
}

/**
 * Installs a Freighter stand-in that is detected but has not granted access yet.
 * `@stellar/freighter-api` talks to the extension through window messages, so the
 * mock answers those and only reports the site as allowed after REQUEST_ACCESS.
 */
async function mockFreighter(page: Page) {
  await page.addInitScript(
    ({ addr, signed }) => {
      let allowed = false;
      window.addEventListener('message', (event) => {
        if (event.data?.source !== 'FREIGHTER_EXTERNAL_MSG_REQUEST') return;
        if (event.data.type === 'REQUEST_ACCESS') allowed = true;
        window.postMessage(
          {
            source: 'FREIGHTER_EXTERNAL_MSG_RESPONSE',
            // The misspelled key is what the Freighter API expects.
            messagedId: event.data.messageId,
            isConnected: true,
            isAllowed: allowed,
            publicKey: allowed ? addr : '',
            signedBlob: signed,
            signerAddress: addr,
          },
          window.location.origin,
        );
      });
    },
    { addr: WALLET_ADDRESS, signed: SIGNED_CHALLENGE },
  );
}

test.describe('Settings page', () => {
  test.beforeEach(async ({ page }) => {
    await mockFreighter(page);
    await page.goto('/settings');

    // This status only renders once the client has finished its wallet check, so
    // waiting for it also guarantees the controls below are interactive.
    await expect(page.getByText('Freighter detected — permission required')).toBeVisible();
  });

  test('connects a wallet, signs in, and signs out', async ({ page }) => {
    const main = page.locator('#main-content');
    const token = testJwt(WALLET_ADDRESS);
    let verifyBody: unknown;

    await page.route(/\/auth\/challenge$/, (route) =>
      route.fulfill({ json: { challenge: CHALLENGE } }),
    );
    await page.route(/\/auth\/verify$/, (route) => {
      verifyBody = route.request().postDataJSON();
      return route.fulfill({ json: { token } });
    });
    await page.route(/\/auth\/logout$/, (route) =>
      route.fulfill({ json: { message: 'Logged out' } }),
    );

    await expect(main.getByText('Disconnected', { exact: true })).toBeVisible();
    await expect(main.getByText('No active session.')).toBeVisible();

    await main.getByRole('button', { name: 'Connect Freighter' }).click();
    await expect(main.getByText('Connected', { exact: true })).toBeVisible();
    await expect(main.getByText(WALLET_ADDRESS, { exact: true })).toBeVisible();

    await main.getByRole('button', { name: 'Sign In' }).click();
    await expect(main.getByText('Authenticated', { exact: true })).toBeVisible();
    await expect(main.getByText(/^Active — stored in sessionStorage/)).toBeVisible();
    expect(verifyBody).toEqual({
      walletAddress: WALLET_ADDRESS,
      signedChallenge: SIGNED_CHALLENGE,
    });
    expect(await page.evaluate(() => window.sessionStorage.getItem('amana_jwt'))).toBe(token);

    await main.getByRole('button', { name: 'Sign Out' }).click();
    await expect(main.getByRole('button', { name: 'Sign In' })).toBeVisible();
    await expect(main.getByText('No active session.')).toBeVisible();
    expect(await page.evaluate(() => window.sessionStorage.getItem('amana_jwt'))).toBeNull();
  });

  test('updates notification and application preferences', async ({ page }) => {
    const main = page.locator('#main-content');

    const vaultActivity = main.getByRole('switch', { name: 'Vault activity' });
    await expect(vaultActivity).toHaveAttribute('aria-checked', 'false');
    await vaultActivity.click();
    await expect(vaultActivity).toHaveAttribute('aria-checked', 'true');

    // The About section mirrors the selected network.
    await expect(main.getByText('Stellar Testnet', { exact: true })).toBeVisible();
    await main.getByRole('combobox', { name: 'Network' }).selectOption('mainnet');
    await expect(main.getByText('Stellar Mainnet', { exact: true })).toBeVisible();

    const currency = main.getByRole('combobox', { name: 'Preferred currency' });
    await currency.selectOption('EUR');
    await expect(currency).toHaveValue('EUR');

    const autoSignOut = main.getByRole('combobox', { name: 'Auto sign-out' });
    await autoSignOut.selectOption('never');
    await expect(autoSignOut).toHaveValue('never');

    await main.getByRole('button', { name: 'Save preferences' }).click();
    await expect(main.getByRole('status')).toHaveText('Saved');
  });

  test('keeps the selected theme after a reload', async ({ page }) => {
    const darkTheme = page.getByRole('radio', { name: /dark/i });
    await expect(darkTheme).toHaveAttribute('aria-checked', 'false');

    await darkTheme.click();
    await expect(darkTheme).toHaveAttribute('aria-checked', 'true');
    await expect(page.locator('html')).toHaveClass(/\bdark\b/);

    await page.reload();
    await expect(darkTheme).toHaveAttribute('aria-checked', 'true');
    await expect(page.locator('html')).toHaveClass(/\bdark\b/);
  });
});
