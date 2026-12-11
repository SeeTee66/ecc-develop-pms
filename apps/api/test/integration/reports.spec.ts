/**
 * Accountant exports (T2.5, DEC-06): a movement ledger as CSV and a cash summary
 * as PDF. Both are explicitly non-fiscal — no invoice numbering, no VAT logic.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { bootApp, shutdownApp, type TestApp } from './app';
import { ApiClient } from './index';

describe('accountant exports (T2.5)', () => {
  let testApp: TestApp;
  let admin: ApiClient;
  let other: ApiClient;
  let folioId: string;

  beforeAll(async () => {
    testApp = await bootApp();
    admin = new ApiClient(testApp.baseUrl);
    const tenant = await admin.createTenant({
      name: 'Hotel Export',
      timezone: 'Europe/Rome',
      adminEmail: 'export@e2e.test',
      adminPassword: 'supersecret1',
      adminName: 'Export Admin'
    });
    admin.setToken(tenant.data.token);

    const room = await admin.createRoom({ name: 'Doppia Export', baseRate: { amount: 10000, currency: 'EUR' } });
    const reservation = await admin.createReservation({ roomId: room.data.id, guestName: 'Cliente Export', checkIn: '2026-05-10', checkOut: '2026-05-12' });
    await admin.updateReservationState(reservation.data.id, { to: 'confirmed', reason: 'confermata' });
    const stay = await admin.raw<{ id: string }>('POST', '/stays', { reservationId: reservation.data.id });

    const folio = await admin.openFolio(stay.data.id);
    folioId = folio.data.id;
    expect(folio.status).toBe(200);
    const charge = await admin.addFolioMovement(folio.data.id, {
      type: 'charge',
      description: 'Colazione extra',
      amount: { amount: 1500, currency: 'EUR' },
      businessDate: '2026-05-11'
    });
    expect(charge.status).toBe(200);
    const payment = await admin.addFolioMovement(folio.data.id, {
      type: 'payment',
      description: 'Carta (sandbox)',
      amount: { amount: 21500, currency: 'EUR' },
      businessDate: '2026-05-11'
    });
    expect(payment.status).toBe(200);

    other = new ApiClient(testApp.baseUrl);
    const t2 = await other.createTenant({
      name: 'Hotel Export B',
      timezone: 'Europe/Rome',
      adminEmail: 'export-b@e2e.test',
      adminPassword: 'supersecret1',
      adminName: 'B Admin'
    });
    other.setToken(t2.data.token);
  }, 240_000);

  afterAll(async () => {
    await shutdownApp(testApp);
  }, 120_000);

  it('exports the movement ledger as CSV with totals', async () => {
    const csv = await admin.rawText('/reports/ledger.csv?from=2026-05-01&to=2026-06-01');
    expect(csv.status).toBe(200);
    expect(csv.contentType).toContain('text/csv');

    const lines = csv.text.trim().split('\n');
    expect(lines[0]).toBe('data,tipo,sorgente,descrizione,folio,importo,valuta');
    // 2 room nights + 1 extra charge + 1 payment
    expect(lines.filter((l) => l.startsWith('2026-05-1'))).toHaveLength(4);
    expect(csv.text).toContain('room_night');
    expect(csv.text).toContain('Colazione extra');
    expect(csv.text).toContain(',TOTALE,,addebiti,,215.00,EUR');
    expect(csv.text).toContain(',TOTALE,,incassi,,215.00,EUR');
  });

  it('exports a readable PDF summary', async () => {
    const pdf = await admin.rawText('/reports/summary.pdf?from=2026-05-01&to=2026-06-01');
    expect(pdf.status).toBe(200);
    expect(pdf.contentType).toContain('application/pdf');
    expect(pdf.text.startsWith('%PDF-1.4')).toBe(true);
    expect(pdf.text).toContain('/Type /Page');
    expect(pdf.text).toContain('(Riepilogo di cassa) Tj');
    expect(pdf.text).toContain('(Saldo:    0.00 EUR) Tj');
    expect(pdf.text).toContain('Documento non fiscale');
    expect(pdf.text.trimEnd().endsWith('%%EOF')).toBe(true);
  });

  it('does not leak another tenant into the export', async () => {
    const csv = await other.rawText('/reports/ledger.csv?from=2026-05-01&to=2026-06-01');
    expect(csv.status).toBe(200);
    const lines = csv.text.trim().split('\n');
    expect(lines.filter((l) => l.startsWith('2026-05-1'))).toHaveLength(0);
  });

  it('neutralises spreadsheet formulas in free-text cells (CSV injection)', async () => {

    const malicious = "=cmd|' /C calc'!A0";
    const created = await admin.addFolioMovement(folioId, {
      type: 'charge',
      description: malicious,
      amount: { amount: 100, currency: 'EUR' },
      businessDate: '2026-05-11'
    });
    expect(created.status).toBe(200);

    const csv = await admin.rawText('/reports/ledger.csv?from=2026-05-01&to=2026-06-01');
    expect(csv.status).toBe(200);
    expect(csv.text).toContain("manual,'=cmd");
    expect(csv.text).not.toContain('\n=cmd');
    expect(csv.text).not.toContain('2026-05-11,charge,manual,=cmd');
  });
});
