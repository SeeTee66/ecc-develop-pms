/**
 * FR-25-06 — the integration console reports each connector's real state and can
 * pause the outward-only ones. The pause is visible immediately, with its reason,
 * and can be reverted; nothing is hidden behind a healthy-looking badge.
 */
import { expect, test } from '@playwright/test';
import { login, seedTenant } from './fixtures';

test('pauses and resumes the channel connector from the integration console', async ({ page }) => {
  const tenant = await seedTenant();
  await login(page, tenant);

  await page.getByRole('link', { name: 'Integrazioni' }).click();
  await expect(page.getByRole('heading', { name: 'Integrazioni' })).toBeVisible();

  const ari = page.getByTestId('connector-siteminder_ari');
  await expect(ari).toBeVisible();
  await expect(ari).toContainText('SiteMinder');
  await expect(ari).toContainText('Operativo');

  await ari.getByLabel('Motivo').fill('manutenzione canale E2E');
  await ari.getByRole('button', { name: 'Metti in pausa' }).click();

  await expect(ari).toContainText('In pausa');
  await expect(ari).toContainText('manutenzione canale E2E');

  await ari.getByRole('button', { name: 'Riprendi' }).click();
  await expect(ari).toContainText('Operativo');
  await expect(ari).not.toContainText('manutenzione canale E2E');

  // Connectors configured by environment are reported read-only.
  const payments = page.getByTestId('connector-stripe_payments');
  await expect(payments).toContainText('Configurato da ambiente');
});
