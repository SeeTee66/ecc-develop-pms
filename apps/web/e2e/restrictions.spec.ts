/**
 * Stay restrictions E2E (FR-06-03): a revenue rule entered by the operator
 * must exclude the offer with a reason and must stop a booking, then allow it
 * again once the rule is relaxed. Real stack: PostgreSQL + NestJS + Next.
 */
import { expect, test } from '@playwright/test';

import { isoDate, login, seedTenant } from './fixtures';

const CHECK_IN = isoDate(14); // two nights: below the 3-night rule below
const CHECK_OUT = isoDate(16);

test('a minimum-stay rule blocks the stay with a reason and can be relaxed', async ({ page }) => {
  const tenant = await seedTenant();
  await login(page, tenant);

  await page.getByLabel('Nome').fill('Camera Restrizioni');
  await page.getByLabel('Tariffa base (EUR/notte)').fill('180');
  await page.getByRole('button', { name: 'Aggiungi camera' }).click();
  await expect(page.getByRole('row', { name: /Camera Restrizioni/ })).toBeVisible();

  // Rule: property-wide minimum stay of 3 nights on the arrival date.
  await page.goto(`/restrictions?from=${CHECK_IN}&to=${CHECK_OUT}`);
  const form = page.getByTestId('restriction-form');
  await form.getByLabel('Data').fill(CHECK_IN);
  await form.getByLabel('Min notti').fill('3');
  await form.getByRole('button', { name: 'Salva restrizione' }).click();

  const row = page.getByTestId('restriction-row').first();
  await expect(row).toContainText(CHECK_IN);
  await expect(row).toContainText('minimo 3 notti');

  // Availability reports the restriction instead of a silent "no".
  await page.goto(`/reservations?from=${CHECK_IN}&to=${CHECK_OUT}`);
  await expect(page.getByText('Camera Restrizioni: vincolata')).toBeVisible();

  // A two-night booking is refused with an explicit reason.
  const reservationForm = page.locator('form').filter({ has: page.getByRole('button', { name: 'Prenota' }) });
  await reservationForm.getByLabel('Check-in').fill(CHECK_IN);
  await reservationForm.getByLabel('Check-out').fill(CHECK_OUT);
  await reservationForm.getByLabel('Ospite', { exact: true }).fill('Ospite Vincolato');
  await reservationForm.getByRole('button', { name: 'Prenota' }).click();
  await expect(page.locator('p[role="alert"]')).toContainText('Soggiorno bloccato da una restrizione');

  // Relaxing the rule (same scope/date/channel) upserts the row to 2 nights.
  await page.goto(`/restrictions?from=${CHECK_IN}&to=${CHECK_OUT}`);
  const relax = page.getByTestId('restriction-form');
  await relax.getByLabel('Data').fill(CHECK_IN);
  await relax.getByLabel('Min notti').fill('2');
  await relax.getByRole('button', { name: 'Salva restrizione' }).click();
  const updated = page.getByTestId('restriction-row').first();
  await expect(updated).toContainText('minimo 2 notti');
  await expect(page.getByTestId('restriction-row')).toHaveCount(1);

  // The same stay now goes through.
  await page.goto(`/reservations?from=${CHECK_IN}&to=${CHECK_OUT}`);
  const retry = page.locator('form').filter({ has: page.getByRole('button', { name: 'Prenota' }) });
  await retry.getByLabel('Check-in').fill(CHECK_IN);
  await retry.getByLabel('Check-out').fill(CHECK_OUT);
  await retry.getByLabel('Ospite', { exact: true }).fill('Ospite Ammesso');
  await retry.getByRole('button', { name: 'Prenota' }).click();
  await expect(page.getByText('Ospite Ammesso')).toBeVisible();
});
