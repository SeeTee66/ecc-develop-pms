/**
 * T0 front-office E2E (real stack: PostgreSQL + NestJS API + Next web).
 *
 * Covers the flows that were verified manually during the UI increment and adds
 * a hard-failing regression for each: login, room creation + cleaning state
 * machine, availability, reservation lifecycle, front-office stay lifecycle and
 * the business-date close.
 */
import { expect, test } from '@playwright/test';

import { isoDate, login, seedTenant } from './fixtures';

const CHECK_IN = isoDate(14);
const CHECK_OUT = isoDate(16);

test.describe.configure({ mode: 'serial' });

test('login page rejects bad credentials and accepts the seeded admin', async ({ page }) => {
  const tenant = await seedTenant();

  await page.goto('/');
  await page.getByLabel('Email').fill(tenant.email);
  await page.getByLabel('Password').fill('wrong-password');
  await page.getByRole('button', { name: 'Accedi' }).click();
  await expect(page.locator('p[role="alert"]')).toContainText('Credenziali non valide');

  await login(page, tenant);
  await expect(page.getByText(tenant.name)).toBeVisible();
});

test('operator creates a room, advances its cleaning state and sees it in availability', async ({ page }) => {
  const tenant = await seedTenant();
  await login(page, tenant);

  await page.getByLabel('Nome').fill('Camera E2E');
  await page.getByLabel('Tariffa base (EUR/notte)').fill('123.45');
  await page.getByRole('button', { name: 'Aggiungi camera' }).click();

  const row = page.getByRole('row', { name: /Camera E2E/ });
  await expect(row).toBeVisible();
  await expect(row).toContainText('123.45 EUR');
  await expect(row).toContainText('Da pulire');

  // dirty → in_cleaning (the only allowed first move) with a reason.
  await row.getByPlaceholder('motivo').fill('pulizia avviata');
  await row.getByRole('button', { name: 'Salva' }).click();
  await expect(row).toContainText('In pulizia');

  await page.goto(`/reservations?from=${CHECK_IN}&to=${CHECK_OUT}`);
  await expect(page.getByText('Camera E2E: vendibile')).toBeVisible();
});

test('reservation lifecycle: create → confirm → availability blocked', async ({ page }) => {
  const tenant = await seedTenant();
  await login(page, tenant);

  await page.getByLabel('Nome').fill('Suite E2E');
  await page.getByLabel('Tariffa base (EUR/notte)').fill('200');
  await page.getByRole('button', { name: 'Aggiungi camera' }).click();
  await expect(page.getByRole('row', { name: /Suite E2E/ })).toBeVisible();

  await page.goto('/reservations');
  await page.locator('select[name="roomId"]').selectOption({ label: 'Suite E2E' });
  await page.locator('input[name="checkIn"]').fill(CHECK_IN);
  await page.locator('input[name="checkOut"]').fill(CHECK_OUT);
  await page.getByLabel('Ospite').fill('Giulia E2E');
  await page.getByRole('button', { name: 'Prenota' }).click();

  const row = page.getByRole('row', { name: /Giulia E2E/ });
  await expect(row).toContainText('Provvisoria');
  // Price snapshot taken at creation from the room base rate (2 nights × 200).
  await expect(row).toContainText('400.00 EUR');

  await row.getByRole('button', { name: 'Conferma' }).click();
  await expect(row).toContainText('Confermata');

  await page.goto(`/reservations?from=${CHECK_IN}&to=${CHECK_OUT}`);
  await expect(page.getByText('Suite E2E: occupata')).toBeVisible();
});

test('front-office: open stay from a confirmed reservation, check in, check out', async ({ page }) => {
  const tenant = await seedTenant();
  await login(page, tenant);

  await page.getByLabel('Nome').fill('Camera FO');
  await page.getByLabel('Tariffa base (EUR/notte)').fill('150');
  await page.getByRole('button', { name: 'Aggiungi camera' }).click();

  await page.goto('/reservations');
  await page.locator('select[name="roomId"]').selectOption({ label: 'Camera FO' });
  await page.locator('input[name="checkIn"]').fill(CHECK_IN);
  await page.locator('input[name="checkOut"]').fill(CHECK_OUT);
  await page.getByLabel('Ospite').fill('Luca E2E');
  await page.getByRole('button', { name: 'Prenota' }).click();
  await page.getByRole('row', { name: /Luca E2E/ }).getByRole('button', { name: 'Conferma' }).click();

  await page.goto('/stays');
  await page.getByRole('button', { name: 'Apri soggiorno' }).click();

  const row = page.getByRole('row', { name: /Luca E2E/ });
  await expect(row).toContainText('In attesa');

  await row.getByPlaceholder('motivo').fill('arrivo in reception');
  await row.getByRole('button', { name: 'Check-in' }).click();
  await expect(row).toContainText('In casa');

  await row.getByPlaceholder('motivo').fill('partenza verificata');
  await row.getByRole('button', { name: 'Check-out' }).click();
  await expect(row).toContainText('Terminato');
  await expect(row).toContainText('—');
});

test('business-date close runs from the UI and advances the property date', async ({ page }) => {
  const tenant = await seedTenant();
  await login(page, tenant);

  const header = page.locator('header');
  const before = (await header.textContent()) ?? '';
  const match = before.match(/(\d{4}-\d{2}-\d{2})/);
  expect(match).not.toBeNull();
  const businessDate = match![1]!;

  await page.goto('/close');
  await page.getByRole('button', { name: 'Esegui chiusura' }).click();

  // After the close the pointer has advanced: the panel shows the previous run.
  await expect(page.getByText('Ultima chiusura registrata')).toBeVisible();
  await expect(page.getByText(`Ultima chiusura registrata: ${businessDate}`)).toBeVisible();

  const after = (await page.locator('header').textContent()) ?? '';
  expect(after).not.toContain(businessDate);
});

test('rates: create a plan, quote it night by night, deactivate it', async ({ page }) => {
  const tenant = await seedTenant();
  await login(page, tenant);

  await page.getByLabel('Nome').fill('Camera Tariffe');
  await page.getByLabel('Tariffa base (EUR/notte)').fill('100');
  await page.getByRole('button', { name: 'Aggiungi camera' }).click();
  await expect(page.getByRole('row', { name: /Camera Tariffe/ })).toBeVisible();

  await page.goto('/rates');
  const planForm = page.locator('form').filter({ has: page.locator('input[name="name"]') }).first();
  await planForm.locator('input[name="name"]').fill('Maggio');
  await planForm.locator('input[name="amount"]').fill('120');
  await planForm.locator('input[name="validFrom"]').fill('2026-05-01');
  await planForm.locator('input[name="validTo"]').fill('2026-05-31');
  await planForm.getByRole('button', { name: 'Aggiungi piano' }).click();

  const row = page.getByRole('row', { name: /Maggio/ });
  await expect(row).toContainText('120.00 EUR');
  await expect(row).toContainText('Struttura');

  // Quote 2 nights inside the plan + 1 outside (base rate 100).
  const quoteForm = page.locator('form').filter({ has: page.locator('input[name="from"]') }).first();
  await quoteForm.locator('input[name="from"]').fill('2026-04-30');
  await quoteForm.locator('input[name="to"]').fill('2026-05-02');
  await quoteForm.getByRole('button', { name: 'Calcola' }).click();

  const quoteSection = page.locator('section').filter({ hasText: 'Preventivo notte per notte' });
  await expect(quoteSection.getByRole('row', { name: /2026-04-30/ })).toContainText('100.00 EUR');
  await expect(quoteSection.getByRole('row', { name: /^.*2026-05-01/ })).toContainText('120.00 EUR');
  await expect(quoteSection.getByText('Totale 2 notti: 220.00 EUR')).toBeVisible();

  await row.getByPlaceholder('motivo').fill('fine stagione');
  await row.getByRole('button', { name: 'Ritira' }).click();
  await expect(page.getByText('Nessun piano attivo.')).toBeVisible();
});
