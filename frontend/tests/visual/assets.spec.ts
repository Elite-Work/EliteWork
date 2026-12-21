/**
 * Visual regression test — Assets page (/assets).
 *
 * Covers:
 *  - /assets (authenticated + fixture data — summary cards, allocation, positions)
 *
 * Runs in both chromium-desktop and chromium-mobile projects
 * (configured via playwright.config.ts testMatch).
 */

import { test, expect, FIXTURES } from './fixtures';

test.describe('Assets Page — authenticated', () => {
  test.beforeEach(async ({ authenticatedPage: page }) => {
    // Routes added here take precedence over the shared `{}` catch-all. The
    // patterns match with or without the `/api/v1` version prefix.
    await page.route(/\/trades\/stats$/, (r) => r.fulfill({ json: FIXTURES.stats }));
    await page.route(/\/wallet\/balance$/, (r) => r.fulfill({ json: FIXTURES.walletBalance }));
    await page.route(/\/trades\?/, (r) =>
      r.fulfill({
        json: {
          items: FIXTURES.trades,
          pagination: { page: 1, limit: 100, total: 2, totalPages: 1 },
        },
      }),
    );
  });

  test('main content matches snapshot', async ({ authenticatedPage: page }) => {
    await page.goto('/assets');
    await page.waitForLoadState('networkidle');

    // Confirm the fixture data has replaced the loading skeletons.
    const main = page.locator('main').first();
    await expect(main).toContainText('48,000 cNGN');
    await expect(main).toContainText('17,000 cNGN');
    await expect(main.getByRole('link', { name: /^View asset TRD-FIXTURE-/ })).toHaveCount(2);

    await expect(main).toHaveScreenshot('assets-auth-main.png');
  });
});
