/**
 * Visual regression test — Streams page (/streams).
 *
 * The page renders the same static content with or without a wallet, so the
 * unauthenticated state is the only one captured.
 *
 * Runs in both chromium-desktop and chromium-mobile projects
 * (configured via playwright.config.ts testMatch).
 */

import { test, expect } from './fixtures';

test.describe('Streams Page', () => {
  test('main content matches snapshot', async ({ publicPage: page }) => {
    await page.goto('/streams');
    await page.waitForLoadState('networkidle');
    await expect(page.getByRole('heading', { level: 1, name: 'Vested Token Streams' })).toBeVisible();

    const main = page.locator('main').first();
    await expect(main).toHaveScreenshot('streams-public-main.png');
  });
});
