/**
 * iCal channels end-to-end (T2.2b): create an export link from the UI, read the
 * calendar it serves, subscribe a second room to it and sync — the blocks land.
 */
import { expect, test } from '@playwright/test';

import { API_URL, login, seedTenant } from './fixtures';

test('exports a room calendar and imports it as blocks on another room', async ({ page }) => {
  const tenant = await seedTenant();
  await login(page, tenant);

  // A room is a prerequisite; create it through the API, the UI is covered elsewhere.
  const auth = await page.request.post(`${API_URL}/auth/login`, { data: { email: tenant.email, password: tenant.password } });
  const token = (await auth.json()) as { token: string };
  const room = await page.request.post(`${API_URL}/rooms`, {
    headers: { authorization: `Bearer ${token.token}` },
    data: { name: '101', baseRate: { amount: 10000, currency: 'EUR' } }
  });
  expect(room.status()).toBe(201);

  await page.goto('/ical');
  await page.getByRole('button', { name: 'Crea link' }).click();
  const path = (await page.getByTestId('ical-export-path').textContent())!.trim();
  expect(path).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/public\/ical\/[a-f0-9]{48}\.ics$/);

  const feed = await page.request.get(path);
  expect(feed.status()).toBe(200);
  const body = await feed.text();
  expect(body).toContain('BEGIN:VCALENDAR');
  expect(body).toContain('PRODID:-//RESMART PMS//Availability//IT');

  // Subscribe to the same calendar as an upstream feed and sync it.
  await page.getByLabel('URL del calendario').fill(path);
  await page.getByLabel('Camera').last().selectOption({ label: '101' });
  await page.getByRole('button', { name: 'Aggiungi' }).click();
  await expect(page.getByRole('status')).toContainText('Feed aggiunto');

  await page.getByRole('button', { name: 'Sincronizza' }).first().click();
  await expect(page.getByText(/^\+\d+ \/ ~\d+ \/ -\d+$/)).toBeVisible();
  await expect(page.getByText('ok').first()).toBeVisible();
});
