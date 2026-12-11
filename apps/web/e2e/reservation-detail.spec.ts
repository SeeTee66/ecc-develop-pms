/**
 * Reservation detail (FR-02-02/FR-02-09, gap "snapshot non esposto nella UI"):
 * the list links to a detail page that renders the frozen night-by-night price
 * snapshot of the reservation that was actually sold.
 */
import { expect, test } from '@playwright/test';

import { isoDate, login, seedTenant } from './fixtures';

const CHECK_IN = isoDate(20);
const CHECK_OUT = isoDate(22); // 2 nights

test('reservation detail shows the frozen nightly price snapshot', async ({ page }) => {
  const tenant = await seedTenant();
  await login(page, tenant);

  await page.getByLabel('Nome').fill('Camera Dettaglio');
  await page.getByLabel('Tariffa base (EUR/notte)').fill('120');
  await page.getByRole('button', { name: 'Aggiungi camera' }).click();
  await expect(page.getByRole('row', { name: /Camera Dettaglio/ })).toBeVisible();

  await page.goto('/reservations');
  await page.locator('select[name="roomId"]').selectOption({ label: 'Camera Dettaglio' });
  await page.locator('input[name="checkIn"]').fill(CHECK_IN);
  await page.locator('input[name="checkOut"]').fill(CHECK_OUT);
  await page.getByLabel('Ospite', { exact: true }).fill('Giulia Dettaglio');
  await page.getByRole('button', { name: 'Prenota' }).click();

  await page.getByRole('link', { name: 'Giulia Dettaglio' }).click();
  await page.waitForURL(/\/reservations\/[0-9a-f-]{36}$/);

  const detail = page.getByTestId('reservation-detail');
  await expect(detail).toContainText('Giulia Dettaglio');
  await expect(detail).toContainText('Camera Dettaglio');

  const nights = page.getByTestId('night-row');
  await expect(nights).toHaveCount(2);
  await expect(nights.nth(0)).toContainText(CHECK_IN);
  await expect(nights.nth(1)).toContainText(isoDate(21));
  await expect(nights.nth(0)).toContainText('120.00 EUR');

  await expect(page.getByTestId('price-subtotal')).toHaveText('240.00 EUR');
  await expect(page.getByTestId('price-total')).toHaveText('240.00 EUR');

  // Detail is reachable from the list and the back link returns to it.
  await page.getByRole('link', { name: '← Prenotazioni' }).click();
  await page.waitForURL('**/reservations');
  await expect(page.getByRole('row', { name: /Giulia Dettaglio/ })).toContainText('240.00 EUR');
});
