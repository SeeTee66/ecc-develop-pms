/**
 * T3.21 guest portal upselling (FR-15-03/04): the in-house guest sees an active
 * offer with its incremental price, orders it from the portal, and the single
 * charge lands on the room folio (100.00 → 115.00 EUR). Real stack, synthetic tenant.
 */
import { expect, test } from '@playwright/test';

import { isoDate, login, seedTenant } from './fixtures';

const CHECK_IN = isoDate(20);
const CHECK_OUT = isoDate(21);

test('guest orders an extra from the portal and the charge lands on the room account', async ({ page }) => {
  const tenant = await seedTenant();
  await login(page, tenant);

  await page.getByLabel('Nome').fill('Camera Portale');
  await page.getByLabel('Tariffa base (EUR/notte)').fill('100');
  await page.getByRole('button', { name: 'Aggiungi camera' }).click();
  await expect(page.getByRole('row', { name: /Camera Portale/ })).toBeVisible();

  await page.goto('/reservations');
  await page.locator('select[name="roomId"]').selectOption({ label: 'Camera Portale' });
  await page.locator('input[name="checkIn"]').fill(CHECK_IN);
  await page.locator('input[name="checkOut"]').fill(CHECK_OUT);
  await page.getByLabel('Ospite', { exact: true }).fill('Chiara Portale');
  await page.getByRole('button', { name: 'Prenota' }).click();

  const reservationRow = page.getByRole('row', { name: /Chiara Portale/ });
  await reservationRow.getByRole('button', { name: 'Conferma' }).click();
  await expect(reservationRow).toContainText('Confermata');

  await page.goto('/stays');
  await page.getByRole('button', { name: 'Apri soggiorno' }).click();
  const stayRow = page.getByRole('row', { name: /Chiara Portale/ });
  await stayRow.getByPlaceholder('motivo').fill('arrivo in reception');
  await stayRow.getByRole('button', { name: 'Check-in' }).click();
  await expect(stayRow).toContainText('In casa');

  await page.goto('/cashiering');
  const cashRow = page.getByRole('row', { name: /Chiara Portale/ });
  await cashRow.getByRole('button', { name: 'Apri cassa' }).click();
  await expect(cashRow).toContainText('Aperta');
  await expect(cashRow).toContainText('100.00 EUR');

  await page.goto('/upsells');
  await page.getByLabel('Nome offerta').fill('Colazione in camera');
  await page.getByLabel('Prezzo (EUR)').fill('15');
  await page.getByLabel('Descrizione (facoltativa)').fill('Servita dalle 7 alle 10');
  await page.getByRole('button', { name: 'Crea offerta' }).click();
  await expect(page.getByTestId('upsell-offer').filter({ hasText: 'Colazione in camera' })).toContainText('15.00 EUR');

  // The guest arrives at the portal with the token from the reservation detail.
  await page.goto('/reservations');
  await page.getByRole('link', { name: 'Chiara Portale' }).click();
  const portalHref = await page.getByRole('link', { name: "Apri il portale dell'ospite" }).getAttribute('href');
  expect(portalHref).toBeTruthy();
  await page.goto(portalHref!);

  const offer = page.getByTestId('portal-offer').filter({ hasText: 'Colazione in camera' });
  await expect(offer).toContainText('15.00 EUR');
  await expect(offer).toContainText('Servita dalle 7 alle 10');
  await offer.getByRole('button', { name: 'Aggiungi al conto' }).click();
  await expect(page.getByRole('status')).toContainText('Servizio aggiunto al conto');
  await expect(offer).toContainText('Aggiunto al conto');

  // The room account carries the original night plus the ordered extra, once.
  await page.goto('/cashiering');
  await expect(page.getByText('Upsell: Colazione in camera')).toBeVisible();
  await expect(page.getByRole('row', { name: /Chiara Portale/ })).toContainText('115.00 EUR');
});
