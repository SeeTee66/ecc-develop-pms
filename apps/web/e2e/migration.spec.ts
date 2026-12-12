/**
 * X.4 / E2E-15 — migration console: an export is analysed (never imported), the
 * reconciliation must quadrare, and only then the cutover can be approved.
 */
import { expect, test } from '@playwright/test';

import { isoDate, login, seedTenant } from './fixtures';

const IN = isoDate(60);
const MID = isoDate(61);
const OUT = isoDate(62);

function envelope(): string {
  return JSON.stringify({
    format: 'resmart.legacy-export/1',
    property: { name: 'Hotel Legacy E2E', timezone: 'Europe/Rome', currency: 'EUR' },
    rooms: [{ code: '201', name: 'Matrimoniale 201', baseRateMinor: 12000 }],
    ratePlans: [],
    guests: [{ code: 'G1', firstName: 'Luca', lastName: 'Verdi', email: 'luca@legacy.test', phone: null }],
    reservations: [
      {
        code: 'L-1',
        roomCode: '201',
        guestCode: 'G1',
        guestName: 'Luca Verdi',
        checkIn: IN,
        checkOut: OUT,
        state: 'confirmed',
        totalMinor: 24000,
        currency: 'EUR',
        nightly: [
          { date: IN, amountMinor: 12000 },
          { date: MID, amountMinor: 12000 }
        ]
      }
    ],
    openBalances: [{ reservationCode: 'L-1', balanceMinor: 4000 }],
    payments: [{ reservationCode: 'L-1', amountMinor: 20000 }],
    totals: { receivableMinor: 4000, paymentsMinor: 20000 }
  });
}

test('the migration console analyses an export and approves the cutover only when it reconciles', async ({ page }) => {
  const tenant = await seedTenant();
  await login(page, tenant);

  await page.goto('/migration');
  await page.getByLabel('Etichetta esportazione').fill('export legacy e2e');
  await page.getByLabel(/Esportazione \(JSON/).fill(envelope());
  await page.getByRole('button', { name: 'Analizza esportazione' }).click();

  await expect(page.getByTestId('migration-created')).toBeVisible();
  const run = page.getByTestId('migration-run').filter({ hasText: 'export legacy e2e' });
  await expect(run).toBeVisible();
  await expect(run.getByTestId('migration-blocking')).toHaveText('0');
  await expect(run.getByTestId('migration-reconciliation')).toContainText('quadra');
  await expect(run.getByTestId('migration-status')).toHaveText('Analisi (dry run)');

  await run.getByLabel(/Nota di approvazione/).fill('finestra notturna 22/12, vecchio sistema spento alle 02:00');
  await run.getByRole('button', { name: 'Approva cutover' }).click();

  await expect(page.getByTestId('migration-approved')).toBeVisible();
  const approved = page.getByTestId('migration-run').filter({ hasText: 'export legacy e2e' });
  await expect(approved.getByTestId('migration-status')).toHaveText('Cutover approvato');
  await expect(approved).toContainText('finestra notturna 22/12');
});

test('a mismatched export blocks the cutover and cannot be approved', async ({ page }) => {
  const tenant = await seedTenant();
  await login(page, tenant);

  const broken = JSON.stringify({
    ...JSON.parse(envelope()),
    totals: { receivableMinor: 5500, paymentsMinor: 20000 }
  });

  await page.goto('/migration');
  await page.getByLabel('Etichetta esportazione').fill('export saldi discordanti');
  await page.getByLabel(/Esportazione \(JSON/).fill(broken);
  await page.getByRole('button', { name: 'Analizza esportazione' }).click();

  const run = page.getByTestId('migration-run').filter({ hasText: 'export saldi discordanti' });
  await expect(run.getByTestId('migration-issues')).toContainText('RECEIVABLE_MISMATCH');
  await expect(run).toContainText('differenza 15.00 EUR');
  await expect(run.getByRole('button', { name: 'Approva cutover' })).toHaveCount(0);
  await expect(run).toContainText('Approvazione non disponibile');
});

test('the approved export can be applied once and the console shows what was written', async ({ page }) => {
  const tenant = await seedTenant();
  await login(page, tenant);

  await page.goto('/migration');
  await page.getByLabel('Etichetta esportazione').fill('export da applicare');
  await page.getByLabel(/Esportazione \(JSON/).fill(envelope());
  await page.getByRole('button', { name: 'Analizza esportazione' }).click();

  const run = page.getByTestId('migration-run').filter({ hasText: 'export da applicare' });
  await run.getByLabel(/Nota di approvazione/).fill('finestra notturna 13/12, vecchio sistema spento');
  await run.getByRole('button', { name: 'Approva cutover' }).click();

  const approved = page.getByTestId('migration-run').filter({ hasText: 'export da applicare' });
  await expect(approved.getByTestId('migration-status')).toHaveText('Cutover approvato');

  await approved.getByLabel(/Riesporta l’esportazione approvata/).fill(envelope());
  await approved.getByLabel(/Nota di applicazione/).fill('applicato dal direttore in finestra notturna');
  await approved.getByRole('button', { name: 'Applica import' }).click();

  await expect(page.getByTestId('migration-applied')).toBeVisible();
  const applied = page.getByTestId('migration-run').filter({ hasText: 'export da applicare' });
  await expect(applied.getByTestId('migration-status')).toHaveText('Import applicato');
  await expect(applied.getByTestId('migration-applied-counts')).toContainText('prenotazioni 1');
  await expect(applied.getByTestId('migration-applied-counts')).toContainText('saldo iniziale 40.00 EUR');
  await expect(applied.getByRole('button', { name: 'Applica import' })).toHaveCount(0);
});
