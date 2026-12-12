/**
 * UX-01 / FR-25-02: an administrator creates a housekeeping account and, logging
 * in as that role, sees only the navigation its permissions allow. Real stack,
 * synthetic tenant. The API remains the authority (spec §2.2).
 */
import { expect, test } from '@playwright/test';

import { login, seedTenant } from './fixtures';

test('role-based navigation follows the created account permissions', async ({ page }) => {
  const tenant = await seedTenant();
  await login(page, tenant);

  // The admin sees the staff management entry and creates a housekeeping account.
  await expect(page.getByRole('link', { name: 'Utenti', exact: true })).toBeVisible();
  await page.goto('/users');
  await page.getByLabel('Nome', { exact: true }).fill('Sara Pulizie');
  await page.getByLabel('Email', { exact: true }).fill(tenant.email.replace('admin-', 'sara-'));
  await page.locator('select[name="role"]').selectOption('housekeeping');
  await page.getByLabel('Password iniziale').fill('pulizie-pass-1');
  await page.getByRole('button', { name: 'Crea utente' }).click();

  const row = page.getByTestId('user-row').filter({ hasText: 'Sara Pulizie' });
  await expect(row).toContainText('Housekeeping');

  // Log out and log in with the new account through the real form.
  await page.getByRole('button', { name: 'Esci' }).click();
  await page.waitForURL('**/');
  await page.getByLabel('Email').fill(tenant.email.replace('admin-', 'sara-'));
  await page.getByLabel('Password').fill('pulizie-pass-1');
  await page.getByRole('button', { name: 'Accedi' }).click();
  await page.waitForURL('**/rooms');

  // Allowed areas stay; management areas disappear from the shell.
  await expect(page.getByRole('link', { name: 'Housekeeping', exact: true })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Soggiorni', exact: true })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Camere', exact: true })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Tariffe', exact: true })).toHaveCount(0);
  await expect(page.getByRole('link', { name: 'Email', exact: true })).toHaveCount(0);
  await expect(page.getByRole('link', { name: 'Utenti', exact: true })).toHaveCount(0);
  await expect(page.getByRole('link', { name: 'Cassa', exact: true })).toHaveCount(0);
  await expect(page.getByRole('link', { name: 'Organizzazione', exact: true })).toHaveCount(0);

  // A direct link does not leak the data: the API refuses and the page stays empty.
  await page.goto('/rates');
  await expect(page.getByText('Alta stagione')).toHaveCount(0);
  await expect(page.getByRole('link', { name: 'Utenti', exact: true })).toHaveCount(0);
});

test('a disabled account loses access until an administrator reactivates it', async ({ page }) => {
  const tenant = await seedTenant();
  const staffEmail = tenant.email.replace('admin-', 'elena-');
  await login(page, tenant);

  // The administrator creates the account and sees it active.
  await page.goto('/users');
  await page.getByLabel('Nome', { exact: true }).fill('Elena Turno');
  await page.getByLabel('Email', { exact: true }).fill(staffEmail);
  await page.locator('select[name="role"]').selectOption('reception');
  await page.getByLabel('Password iniziale').fill('elena-pass-1');
  await page.getByRole('button', { name: 'Crea utente' }).click();

  const row = page.getByTestId('user-row').filter({ hasText: 'Elena Turno' });
  await expect(row).toContainText('Attivo');

  // Nobody can disable themselves: the current account has no action.
  const own = page.getByTestId('user-row').filter({ hasText: 'Admin E2E' });
  await expect(own.getByRole('button', { name: 'Disattiva' })).toHaveCount(0);

  // Disable the account: the roster reflects the lifecycle state.
  await row.getByRole('button', { name: 'Disattiva' }).click();
  await expect(row).toContainText('Disattivato');

  // The disabled account cannot sign in and gets an explicit message.
  await page.getByRole('button', { name: 'Esci' }).click();
  await page.waitForURL('**/');
  await page.getByLabel('Email').fill(staffEmail);
  await page.getByLabel('Password').fill('elena-pass-1');
  await page.getByRole('button', { name: 'Accedi' }).click();
  await expect(page.getByText('Account disattivato')).toBeVisible();
  expect(page.url()).not.toContain('/rooms');

  // Reactivation restores access through a fresh login.
  await login(page, tenant);
  await page.goto('/users');
  const again = page.getByTestId('user-row').filter({ hasText: 'Elena Turno' });
  await again.getByRole('button', { name: 'Riattiva' }).click();
  await expect(again).toContainText('Attivo');
});
