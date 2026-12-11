/**
 * T4.3 organization UI (DEC-19/20/21/22, option B): a property admin generates a
 * one-time consent code; the organization admin can attach that property only with
 * the code, sees the consolidated KPI row, and revocation removes it.
 */
import { expect, test } from '@playwright/test';

import { login, seedTenant } from './fixtures';

test('organization aggregates a property only with its consent code, then revokes it', async ({ page }) => {
  const property = await seedTenant();
  await login(page, property);

  await page.goto('/organization');
  await page.getByRole('button', { name: 'Genera codice di consenso' }).click();
  const code = await page.getByTestId('consent-code').textContent();
  expect(code).toMatch(/^[A-F0-9]{10}$/);

  const group = await seedTenant();
  await page.context().clearCookies();
  await login(page, group);

  await page.goto('/organization');
  await page.getByLabel('Nome').fill('Gruppo E2E');
  await page.getByRole('button', { name: 'Crea' }).click();
  await expect(page.getByRole('status').first()).toContainText('Organizzazione creata');

  await page.getByLabel('Slug struttura').fill(property.slug);
  await page.getByLabel('Codice di consenso').fill(code!);
  await page.getByRole('button', { name: 'Collega' }).click();
  await expect(page.getByRole('status').first()).toContainText('Struttura collegata');

  const row = page.getByRole('row', { name: new RegExp(property.slug) });
  await expect(row).toBeVisible();
  await expect(row).toContainText(property.name);

  await page.getByRole('button', { name: 'Revoca' }).click();
  await expect(page.getByRole('status').first()).toContainText('Collegamento revocato');
  await expect(page.getByText('Nessuna struttura collegata.')).toBeVisible();
});
