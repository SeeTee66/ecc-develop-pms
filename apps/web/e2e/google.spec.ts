/**
 * Google Hotel Ads feed end-to-end (T2.2d): create the token from the UI, then fetch
 * the XML Google would fetch and see a real price for a real room.
 */
import { expect, test } from '@playwright/test';

import { API_URL, login, seedTenant } from './fixtures';

test('creates a Google feed and serves prices for the hotel', async ({ page }) => {
  const tenant = await seedTenant();
  await login(page, tenant);

  const auth = await page.request.post(`${API_URL}/auth/login`, { data: { email: tenant.email, password: tenant.password } });
  const token = (await auth.json()) as { token: string };
  const room = await page.request.post(`${API_URL}/rooms`, {
    headers: { authorization: `Bearer ${token.token}` },
    data: { name: '401', baseRate: { amount: 9900, currency: 'EUR' } }
  });
  const roomId = ((await room.json()) as { id: string }).id;

  await page.goto('/google');
  await page.getByLabel('Hotel ID').fill('hotel_e2e_01');
  await page.getByRole('button', { name: 'Crea feed' }).click();

  const template = (await page.getByTestId('google-prices-path').textContent())!.trim();
  expect(template).toContain('/public/google/');
  const url = template.replace('{checkin}', '2027-08-10').replace('{nights}', '1');

  const res = await page.request.get(url);
  expect(res.status()).toBe(200);
  const xml = await res.text();
  expect(xml).toContain('<Property>hotel_e2e_01</Property>');
  expect(xml).toContain(`<RoomID>${roomId}</RoomID>`);
  expect(xml).toContain('<Baserate currency="EUR">99.00</Baserate>');
});
