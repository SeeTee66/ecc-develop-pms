/**
 * T3.11 email log UI (T2.7 delivery): a public booking records its confirmation
 * email; the read-only registry shows recipient, subject, provider and the real
 * sandbox status without dressing it up as delivered.
 */
import { expect, test } from '@playwright/test';

import { isoDate, login, seedTenant } from './fixtures';

const CHECK_IN = isoDate(10);
const CHECK_OUT = isoDate(12);

test('email log shows the confirmation recorded for a public booking', async ({ page }) => {
  const tenant = await seedTenant();
  await login(page, tenant);

  await page.getByLabel('Nome').fill('Doppia Mail');
  await page.getByLabel('Tariffa base (EUR/notte)').fill('150');
  await page.getByRole('button', { name: 'Aggiungi camera' }).click();
  await expect(page.getByRole('row', { name: /Doppia Mail/ })).toBeVisible();

  await page.goto(`/book/${tenant.slug}?from=${CHECK_IN}&to=${CHECK_OUT}`);
  const card = page.locator('article').filter({ hasText: 'Doppia Mail' });
  await card.getByLabel('Nome').fill('Ospite Mail');
  await card.getByLabel('Email').fill('ospite.mail@example.com');
  await card.getByRole('button', { name: 'Prenota' }).click();
  await expect(page.getByRole('status')).toContainText('Prenotazione registrata');

  await page.goto('/emails');
  const row = page.getByTestId('email-log-row').filter({ hasText: 'ospite.mail@example.com' });
  await expect(row).toContainText('Prenotazione confermata');
  await expect(row).toContainText('Conferma prenotazione');
  await expect(row).toContainText('sandbox');
  await expect(row.getByTestId('email-log-status')).toContainText('Registrata (sandbox)');
});
