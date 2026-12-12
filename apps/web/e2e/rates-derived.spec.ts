/**
 * Derived rate plan E2E (FR-06-02): the operator creates a base plan and a
 * percentage derivation; the quote must recompute the derived price and the
 * plan list must explain where the price comes from.
 */
import { expect, test } from '@playwright/test';

import { isoDate, login, seedTenant } from './fixtures';

const FROM = isoDate(10);
const TO = isoDate(13); // 3 nights

test('a percentage derivation quotes the base plan plus the difference', async ({ page }) => {
  const tenant = await seedTenant();
  await login(page, tenant);

  await page.getByLabel('Nome').fill('Camera Derivata');
  await page.getByLabel('Tariffa base (EUR/notte)').fill('100');
  await page.getByRole('button', { name: 'Aggiungi camera' }).click();
  await expect(page.getByRole('row', { name: /Camera Derivata/ })).toBeVisible();

  await page.goto('/rates');
  const flat = page.getByTestId('flat-plan-form');
  await flat.getByLabel('Nome').fill('Base E2E');
  await flat.getByLabel('Prezzo/notte (EUR)').fill('110');
  await flat.getByLabel('Dal', { exact: true }).fill(FROM);
  await flat.getByLabel('Al', { exact: true }).fill(TO);
  await flat.getByRole('button', { name: 'Aggiungi piano' }).click();
  await expect(page.getByRole('cell', { name: 'Base E2E' })).toBeVisible();

  const derived = page.getByTestId('derived-plan-form');
  await derived.getByLabel('Nome').fill('Derivato +10%');
  await derived.getByLabel('Piano base').selectOption({ label: 'Base E2E' });
  await derived.getByLabel('Tipo').selectOption('percent');
  await derived.getByLabel('Valore (percentuale o EUR)').fill('10');
  await derived.getByLabel('Dal', { exact: true }).fill(FROM);
  await derived.getByLabel('Al', { exact: true }).fill(TO);
  await derived.getByLabel('Priorita').fill('5');
  await derived.getByRole('button', { name: 'Aggiungi piano derivato' }).click();

  const row = page.getByRole('row', { name: /Derivato \+10%/ });
  await expect(row).toContainText('10%');
  await expect(row).toContainText('da Base E2E');

  const quoteForm = page.locator('form').filter({ has: page.getByRole('button', { name: 'Calcola' }) });
  await quoteForm.getByLabel('Camera').selectOption({ label: 'Camera Derivata' });
  await quoteForm.getByLabel('Dal', { exact: true }).fill(FROM);
  await quoteForm.getByLabel('Al', { exact: true }).fill(TO);
  await quoteForm.getByRole('button', { name: 'Calcola' }).click();

  // 110.00 + 10% = 121.00 per night, 3 nights = 363.00
  await expect(page.getByTestId('quote-total')).toContainText('363.00 EUR');
});
