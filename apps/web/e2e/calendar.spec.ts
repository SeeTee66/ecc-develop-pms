/**
 * Calendar batch editing E2E (FR-06-06): preview a price change for a date
 * range, compare it night by night, apply it, and see the stored explicit
 * prices. Then do the same for a booking-engine stop-sell. Real stack:
 * PostgreSQL + NestJS + Next.
 */
import { expect, test } from '@playwright/test';

import { isoDate, login, seedTenant } from './fixtures';

const FROM = isoDate(20);
const TO = isoDate(22); // three nights: 20, 21, 22

test('a price batch is previewed, applied and visible in the calendar', async ({ page }) => {
  const tenant = await seedTenant();
  await login(page, tenant);

  await page.getByLabel('Nome').fill('Camera Batch');
  await page.getByLabel('Tariffa base (EUR/notte)').fill('120');
  await page.getByRole('button', { name: 'Aggiungi camera' }).click();
  await expect(page.getByRole('row', { name: /Camera Batch/ })).toBeVisible();

  await page.goto(`/calendar?from=${FROM}&to=${TO}&kind=price_set&amountEuros=180`);

  // Comparison: three nights created, from 120.00 to 180.00, +180.00 total.
  await expect(page.getByTestId('preview-summary')).toContainText('Crea 3');
  await expect(page.getByTestId('preview-total-delta')).toHaveText('180.00');
  const previewRows = page.getByTestId('preview-price-row');
  await expect(previewRows).toHaveCount(3);
  await expect(previewRows.first()).toContainText('120.00');
  await expect(previewRows.first()).toContainText('180.00');

  // Nothing is written until the batch is applied.
  await expect(page.getByTestId('calendar-rate-row')).toHaveCount(0);

  await page.getByLabel('Motivo').fill('Alta stagione');
  await page.getByRole('button', { name: 'Applica modifica' }).click();

  await expect(page.getByTestId('batch-applied')).toContainText('3');
  const stored = page.getByTestId('calendar-rate-row');
  await expect(stored).toHaveCount(3);
  await expect(stored.first()).toContainText('180.00');

  // Removing the explicit prices restores the plan/base price.
  await page.goto(`/calendar?from=${FROM}&to=${TO}&kind=price_remove`);
  await expect(page.getByTestId('preview-summary')).toContainText('Rimuove 3');
  await page.getByLabel('Motivo').fill('Ripristino');
  await page.getByRole('button', { name: 'Applica modifica' }).click();
  await expect(page.getByTestId('batch-applied')).toContainText('3');
  await expect(page.getByTestId('calendar-rate-row')).toHaveCount(0);
});

test('a restriction batch previews the per-night outcome and applies it', async ({ page }) => {
  const tenant = await seedTenant();
  await login(page, tenant);

  await page.getByLabel('Nome').fill('Camera Batch Restrizioni');
  await page.getByLabel('Tariffa base (EUR/notte)').fill('150');
  await page.getByRole('button', { name: 'Aggiungi camera' }).click();
  await expect(page.getByRole('row', { name: /Camera Batch Restrizioni/ })).toBeVisible();

  await page.goto(`/calendar?from=${FROM}&to=${TO}&kind=restrictions_set&channel=booking_engine&stopSell=1`);

  await expect(page.getByTestId('preview-summary')).toContainText('Crea 3');
  const rows = page.getByTestId('preview-restriction-row');
  await expect(rows).toHaveCount(3);
  await expect(rows.first()).toContainText('Booking engine');
  await expect(rows.first()).toContainText('stop-sell');
  // The batch never claims an external channel was synchronised.
  await expect(page.getByTestId('preview-channels')).toContainText('esterni sincronizzati: no');

  await page.getByLabel('Motivo').fill('Chiusura canale OTA');
  await page.getByRole('button', { name: 'Applica modifica' }).click();
  await expect(page.getByTestId('batch-applied')).toContainText('3');

  // The rules are the same rows the restrictions screen shows.
  await page.goto(`/restrictions?from=${FROM}&to=${TO}`);
  await expect(page.getByTestId('restriction-row').filter({ hasText: 'stop-sell' })).toHaveCount(3);
  await expect(page.getByTestId('restriction-row').first()).toContainText('Booking engine');
});

test('a percent change on the whole property is refused with an explanation', async ({ page }) => {
  const tenant = await seedTenant();
  await login(page, tenant);

  await page.getByLabel('Nome').fill('Camera Batch Percent');
  await page.getByLabel('Tariffa base (EUR/notte)').fill('100');
  await page.getByRole('button', { name: 'Aggiungi camera' }).click();
  await expect(page.getByRole('row', { name: /Camera Batch Percent/ })).toBeVisible();

  // The page itself refuses locally (no room = no single base price).
  await page.goto(`/calendar?from=${FROM}&to=${TO}&kind=price_percent&deltaPct=10`);
  await expect(page.locator('p[role="alert"]')).toContainText('richiede una singola camera');
  await expect(page.getByTestId('preview-price-row')).toHaveCount(0);
});
