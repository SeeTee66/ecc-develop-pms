/**
 * Price adjustments E2E (FR-06-04): an operator enters an occupancy supplement
 * and a promotion; the quote must show the lines and a total equal to their sum.
 * Real stack: PostgreSQL + NestJS + Next. Synthetic data only.
 */
import { expect, test } from '@playwright/test';

import { isoDate, login, seedTenant } from './fixtures';

const FROM = isoDate(10);
const TO = isoDate(13); // 3 nights

test('an occupancy supplement and a promotion show as lines and the total matches', async ({ page }) => {
  const tenant = await seedTenant();
  await login(page, tenant);

  await page.getByLabel('Nome').fill('Camera Supplementi');
  await page.getByLabel('Tariffa base (EUR/notte)').fill('180');
  await page.getByRole('button', { name: 'Aggiungi camera' }).click();
  await expect(page.getByRole('row', { name: /Camera Supplementi/ })).toBeVisible();

  await page.goto('/rates');
  const ruleForm = page.getByTestId('adjustment-form');
  await ruleForm.getByLabel('Nome regola').fill('Terzo letto');
  await ruleForm.getByLabel('Dal', { exact: true }).fill(isoDate(5));
  await ruleForm.getByLabel('Al', { exact: true }).fill(isoDate(20));
  await ruleForm.getByLabel('Persone incluse').fill('2');
  await ruleForm.getByLabel('Extra per persona (EUR)').fill('30');
  await ruleForm.getByLabel('Max occupazione').fill('4');
  await ruleForm.getByRole('button', { name: 'Aggiungi regola' }).click();
  await expect(page.getByTestId('adjustment-row').first()).toContainText('Terzo letto');

  const promoForm = page.getByTestId('adjustment-form');
  await promoForm.getByLabel('Tipo').selectOption('discount');
  await promoForm.getByLabel('Nome regola').fill('Promo lunga permanenza');
  await promoForm.getByLabel('Dal', { exact: true }).fill(isoDate(5));
  await promoForm.getByLabel('Al', { exact: true }).fill(isoDate(20));
  await promoForm.getByLabel('Min notti').fill('3');
  await promoForm.getByLabel('Sconto %').fill('10');
  await promoForm.getByRole('button', { name: 'Aggiungi regola' }).click();
  await expect(page.getByTestId('adjustment-row')).toHaveCount(2);

  const quoteForm = page.locator('form').filter({ has: page.getByRole('button', { name: 'Calcola' }) });
  await quoteForm.getByLabel('Camera').selectOption({ label: 'Camera Supplementi' });
  await quoteForm.getByLabel('Dal', { exact: true }).fill(FROM);
  await quoteForm.getByLabel('Al', { exact: true }).fill(TO);
  await quoteForm.getByLabel('Ospiti').fill('3');
  await quoteForm.getByRole('button', { name: 'Calcola' }).click();

  const lines = page.getByTestId('quote-adjustments');
  await expect(lines).toContainText('Terzo letto');
  await expect(lines).toContainText('90.00 EUR'); // 1 extra x 30 x 3 nights
  await expect(lines).toContainText('Promo lunga permanenza');
  await expect(lines).toContainText('-54.00 EUR'); // 10% of the 540 nightly subtotal
  // 540 nightly + 90 supplement - 54 discount
  await expect(page.getByTestId('quote-total')).toContainText('576.00 EUR');
});
