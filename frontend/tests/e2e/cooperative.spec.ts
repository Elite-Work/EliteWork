import { expect, test, type Page } from '@playwright/test';

const ADMIN_WALLET = 'GDNM7WSJ7VIUVK2TSZ2OQES5XR2663TZEIBFXRDT56B5IRLHERVWSXMU';

const REGISTRATION = {
  name: 'Northern Farmers Alliance',
  adminWallet: ADMIN_WALLET,
  contactEmail: 'admin@northernfarmers.org',
  region: 'Kaduna',
  estimatedMembers: 150,
};

/** Mocks POST /cooperatives/pilot-register; records every submitted body. */
async function mockPilotRegister(page: Page, response: { status: number; json: unknown }) {
  const bodies: unknown[] = [];
  await page.route(/\/cooperatives\/pilot-register$/, (route) => {
    bodies.push(route.request().postDataJSON());
    return route.fulfill(response);
  });
  return bodies;
}

const REGISTERED = {
  status: 201,
  json: {
    ...REGISTRATION,
    id: 'coop-pilot-e2e',
    trialPeriod: true,
    isTrialPeriod: true,
    trialDays: 90,
    trialEndsAt: '2026-06-01T12:00:00.000Z',
    status: 'ACTIVE',
    createdAt: '2026-03-03T12:00:00.000Z',
  },
};

async function fillRegistration(page: Page) {
  await page.getByLabel('Cooperative Name').fill(REGISTRATION.name);
  await page.getByLabel('Admin Stellar Wallet Address').fill(REGISTRATION.adminWallet);
  await page.getByLabel('Contact Email').fill(REGISTRATION.contactEmail);
  await page.getByLabel('Region / State').fill(REGISTRATION.region);
  await page.getByLabel('Estimated Members').fill(String(REGISTRATION.estimatedMembers));
}

test.describe('Cooperative page', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/cooperative');
    await page.waitForLoadState('networkidle');
    await expect(page.getByRole('heading', { name: 'Cooperative Pilot Program' })).toBeVisible();
  });

  test('registers a cooperative and continues to bulk import', async ({ page }) => {
    const bodies = await mockPilotRegister(page, REGISTERED);

    await fillRegistration(page);
    await page.getByRole('button', { name: 'Register Cooperative for Pilot' }).click();

    const confirmation = page.getByTestId('confirmation-state');
    await expect(
      confirmation.getByRole('heading', { name: 'Pilot Registration Confirmed!' }),
    ).toBeVisible();
    await expect(confirmation.getByText('coop-pilot-e2e')).toBeVisible();
    await expect(confirmation.getByText(REGISTRATION.name)).toBeVisible();
    await expect(confirmation.getByText(REGISTRATION.region)).toBeVisible();
    await expect(confirmation.getByText(ADMIN_WALLET)).toBeVisible();
    await expect(confirmation.getByText('90 Days Active')).toBeVisible();
    expect(bodies).toEqual([REGISTRATION]);

    await confirmation.getByRole('link', { name: 'Go to Bulk Import' }).click();
    await expect(page).toHaveURL(/\/cooperative\/bulk-import$/, { timeout: 15_000 });
    await expect(page.getByRole('heading', { name: 'Cooperative bulk import' })).toBeVisible();
  });

  test('returns to an empty form to register another cooperative', async ({ page }) => {
    await mockPilotRegister(page, REGISTERED);

    await fillRegistration(page);
    await page.getByRole('button', { name: 'Register Cooperative for Pilot' }).click();
    await page.getByRole('button', { name: 'Register Another Cooperative' }).click();

    await expect(page.getByTestId('confirmation-state')).toHaveCount(0);
    await expect(page.getByLabel('Cooperative Name')).toHaveValue('');
    await expect(page.getByLabel('Admin Stellar Wallet Address')).toHaveValue('');
  });

  test('shows the API error and keeps the entered details', async ({ page }) => {
    const message = 'Wallet address is already registered in another pilot cohort';
    await mockPilotRegister(page, { status: 409, json: { error: message } });

    await fillRegistration(page);
    await page.getByRole('button', { name: 'Register Cooperative for Pilot' }).click();

    await expect(page.locator('#main-content').getByRole('alert')).toHaveText(message);
    await expect(page.getByTestId('confirmation-state')).toHaveCount(0);
    await expect(page.getByLabel('Cooperative Name')).toHaveValue(REGISTRATION.name);
  });

  test('does not submit while required fields are empty', async ({ page }) => {
    const bodies = await mockPilotRegister(page, REGISTERED);

    await page.getByRole('button', { name: 'Register Cooperative for Pilot' }).click();

    // Native validation blocks the submit and focuses the first invalid field.
    await expect(page.getByLabel('Cooperative Name')).toBeFocused();
    await expect(page.getByTestId('confirmation-state')).toHaveCount(0);
    expect(bodies).toHaveLength(0);
  });
});
