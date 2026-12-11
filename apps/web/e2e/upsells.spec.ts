/**
 * T3.6 reception UI (FR-15-03/04): catalogue an offer, sell it to an in-house
 * stay with an open folio, see the single charge on the cashiering journal and
 * verify a second sale is refused. Real stack, synthetic tenant.
 */
import { expect, test } from '@playwright/test';

import { isoDate, login, seedTenant } from './fixtures';

const CHECK_IN = isoDate(20);
const CHECK_OUT = isoDate(21);

test('reception sells a catalogue offer once and the charge lands on the folio', async ({ page }) => {
  const tenant = await seedTenant();
  await login(page, tenant);

  await page.getByLabel('Nome').fill('Camera Upsell');
  await page.getByLabel('Tariffa base (EUR/notte)').fill('100');
  await page.getByRole('button', { name: 'Aggiungi camera' }).click();
  await expect(page.getByRole('row', { name: /Camera Upsell/ })).toBeVisible();

  await page.goto('/reservations');
  await page.locator('select[name="roomId"]').selectOption({ label: 'Camera Upsell' });
  await page.locator('input[name="checkIn"]').fill(CHECK_IN);
  await page.locator('input[name="checkOut"]').fill(CHECK_OUT);
  await page.getByLabel('Ospite', { exact: true }).fill('Marta Upsell');
  await page.getByRole('button', { name: 'Prenota' }).click();

  const reservationRow = page.getByRole('row', { name: /Marta Upsell/ });
  await reservationRow.getByRole('button', { name: 'Conferma' }).click();
  await expect(reservationRow).toContainText('Confermata');

  await page.goto('/stays');
  await page.getByRole('button', { name: 'Apri soggiorno' }).click();
  const stayRow = page.getByRole('row', { name: /Marta Upsell/ });
  await expect(stayRow).toContainText('In attesa');
  await stayRow.getByPlaceholder('motivo').fill('arrivo in reception');
  await stayRow.getByRole('button', { name: 'Check-in' }).click();
  await expect(stayRow).toContainText('In casa');

  // Open the folio: it posts the night at the sold price (1 night × 100.00).
  await page.goto('/cashiering');
  const cashRow = page.getByRole('row', { name: /Marta Upsell/ });
  await cashRow.getByRole('button', { name: 'Apri cassa' }).click();
  await expect(cashRow).toContainText('Aperta');
  await expect(cashRow).toContainText('100.00 EUR');

  // Catalogue the offer from the reception UI.
  await page.goto('/upsells');
  await page.getByLabel('Nome offerta').fill('Late check-out');
  await page.getByLabel('Prezzo (EUR)').fill('25');
  await page.getByLabel('Descrizione (facoltativa)').fill('Partenza alle 15:00');
  await page.getByRole('button', { name: 'Crea offerta' }).click();
  const offerRow = page.getByTestId('upsell-offer').filter({ hasText: 'Late check-out' });
  await expect(offerRow).toContainText('25.00 EUR');
  await expect(offerRow).toContainText('Attiva');

  // Sell it to the only in-house stay (and the only active offer).
  await page.locator('select[name="stayId"]').selectOption({ index: 0 });
  await page.locator('select[name="offerId"]').selectOption({ index: 0 });
  await page.getByRole('button', { name: 'Vendi' }).click();
  await expect(page.getByTestId('upsell-sold')).toContainText('Offerta venduta');

  // The charge is on the folio journal, once, and the balance grew by 25.00.
  await page.goto('/cashiering');
  await expect(page.getByText('Upsell: Late check-out')).toBeVisible();
  await expect(page.getByRole('row', { name: /Marta Upsell/ })).toContainText('125.00 EUR');

  // A second sale of the same offer on the same stay is refused.
  await page.goto('/upsells');
  await page.locator('select[name="stayId"]').selectOption({ index: 0 });
  await page.locator('select[name="offerId"]').selectOption({ index: 0 });
  await page.getByRole('button', { name: 'Vendi' }).click();
  await expect(page.locator('p[role="alert"]')).toContainText('già stata venduta');
});
