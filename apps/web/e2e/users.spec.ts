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
  await page.getByTestId('user-form').getByLabel('Nome', { exact: true }).fill('Sara Pulizie');
  await page.getByTestId('user-form').getByLabel('Email', { exact: true }).fill(tenant.email.replace('admin-', 'sara-'));
  await page.getByTestId('user-form').locator('select[name="role"]').selectOption('housekeeping');
  await page.getByTestId('user-form').getByLabel('Password iniziale').fill('pulizie-pass-1');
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

test('a disabled account loses access until an administrator reactivates it', async ({ page, browser }) => {
  const tenant = await seedTenant();
  const staffEmail = tenant.email.replace('admin-', 'elena-');
  await login(page, tenant);

  // The administrator creates the account and sees it active.
  await page.goto('/users');
  await page.getByTestId('user-form').getByLabel('Nome', { exact: true }).fill('Elena Turno');
  await page.getByTestId('user-form').getByLabel('Email', { exact: true }).fill(staffEmail);
  await page.getByTestId('user-form').locator('select[name="role"]').selectOption('reception');
  await page.getByTestId('user-form').getByLabel('Password iniziale').fill('elena-pass-1');
  await page.getByRole('button', { name: 'Crea utente' }).click();

  const row = page.getByTestId('user-row').filter({ hasText: 'Elena Turno' });
  await expect(row).toContainText('Attivo');

  // The colleague signs in on a second browser session (own cookie jar).
  const staffContext = await browser.newContext();
  const staffPage = await staffContext.newPage();
  await login(staffPage, { ...tenant, email: staffEmail, password: 'elena-pass-1' });
  await expect(staffPage.getByRole('link', { name: 'Camere', exact: true })).toBeVisible();

  // Revoking sessions leaves the account active but kills the open session at once.
  await row.getByRole('button', { name: 'Revoca sessioni' }).click();
  await expect(page.getByTestId('sessions-revoked')).toContainText('Sessioni revocate: 1');
  await staffPage.goto('/rooms');
  await staffPage.waitForURL('**/');
  await staffContext.close();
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

  // Selective revocation (T3.20): the colleague signs in again, the admin opens
  // the sessions page and revokes only that session; the account stays active.
  const secondContext = await browser.newContext();
  const secondPage = await secondContext.newPage();
  await login(secondPage, { ...tenant, email: staffEmail, password: 'elena-pass-1' });
  await expect(secondPage.getByRole('link', { name: 'Camere', exact: true })).toBeVisible();

  const activeRow = page.getByTestId('user-row').filter({ hasText: 'Elena Turno' });
  await activeRow.getByRole('link', { name: 'Sessioni' }).click();
  await page.waitForURL('**/users/*/sessions');
  const live = page.getByTestId('session-row').filter({ hasText: 'Attiva' });
  await expect(live).toHaveCount(1);
  await live.getByRole('button', { name: 'Revoca sessione' }).click();
  await expect(page.getByTestId('session-revoked')).toContainText('Sessione revocata');
  await expect(page.getByTestId('session-row').filter({ hasText: 'Attiva' })).toHaveCount(0);
  await secondPage.goto('/rooms');
  await secondPage.waitForURL('**/');
  await secondContext.close();
});

test('an invited colleague chooses the password and signs in', async ({ page }) => {
  const tenant = await seedTenant();
  const invitee = tenant.email.replace('admin-', 'paolo-');
  await login(page, tenant);

  // The administrator sends an invitation from the real form.
  await page.goto('/users');
  const form = page.getByTestId('invite-form');
  await form.getByLabel('Nome', { exact: true }).fill('Paolo Invitato');
  await form.getByLabel('Email', { exact: true }).fill(invitee);
  await form.locator('select[name="role"]').selectOption('reception');
  await form.getByRole('button', { name: 'Invia invito' }).click();

  const banner = page.getByTestId('invite-link');
  await expect(banner).toContainText('Invito creato');
  const link = (await banner.locator('code').innerText()).trim();
  expect(link.startsWith('/invite/')).toBe(true);
  const row = page.getByTestId('invite-row').filter({ hasText: 'Paolo Invitato' });
  await expect(row).toContainText('In attesa');

  // The administrator signs out; the invitee uses the link on a clean session.
  await page.getByRole('button', { name: 'Esci' }).click();
  await page.waitForURL('**/');

  // The invitee opens the personal link and chooses the password.
  await page.goto(link);
  await page.getByLabel('Password').fill('paolo-scelta-1');
  await page.getByRole('button', { name: 'Attiva account' }).click();
  await page.waitForURL('**/?account=creato');

  // The new account signs in through the normal form.
  await page.getByLabel('Email').fill(invitee);
  await page.getByLabel('Password').fill('paolo-scelta-1');
  await page.getByRole('button', { name: 'Accedi' }).click();
  await page.waitForURL('**/rooms');
});
