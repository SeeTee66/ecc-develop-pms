/**
 * Integration console (T4.2): create an API key in the UI, call the public /v1
 * API with it, and register a webhook endpoint. No external endpoint is called:
 * delivery is exercised by the API integration suite against a loopback server.
 */
import { expect, test } from '@playwright/test';
import { login, seedTenant } from './fixtures';

const API_URL = process.env.E2E_API_URL ?? 'http://127.0.0.1:4400';

test('creates an API key, calls /v1 and registers a webhook endpoint', async ({ page }) => {
  const tenant = await seedTenant();
  await login(page, tenant);

  await page.getByRole('link', { name: 'Integrazioni' }).click();
  await expect(page.getByRole('heading', { name: 'Integrazioni' })).toBeVisible();

  await page.getByLabel('Nome').first().fill('Chiave E2E');
  await page.getByLabel('Camere (lettura)').check();
  await page.getByLabel('Prenotazioni (lettura)').check();
  await page.getByRole('button', { name: 'Crea chiave' }).click();
  await page.waitForURL('**/integrations?created=key');

  const keyBlock = page.getByTestId('new-api-key');
  await expect(keyBlock).toBeVisible();
  const apiKey = (await keyBlock.locator('code').innerText()).trim();
  expect(apiKey.startsWith('rsk_')).toBe(true);

  const rooms = await page.request.get(`${API_URL}/v1/rooms`, { headers: { 'x-api-key': apiKey } });
  expect(rooms.status()).toBe(200);
  const roomsBody = (await rooms.json()) as { total: number };
  expect(roomsBody.total).toBe(0);

  const forbidden = await page.request.get(`${API_URL}/v1/availability?from=2027-01-01&to=2027-01-02`, {
    headers: { 'x-api-key': apiKey }
  });
  expect(forbidden.status()).toBe(403);

  await page.getByLabel('URL del ricevitore').fill('https://example.test/resmart-hook');
  await page.getByLabel('Prenotazione confermata').check();
  await page.getByRole('button', { name: 'Registra endpoint' }).click();
  await page.waitForURL('**/integrations?created=webhook');

  await expect(page.getByText('https://example.test/resmart-hook')).toBeVisible();
  await expect(page.getByTestId('new-webhook-secret')).toBeVisible();
});
