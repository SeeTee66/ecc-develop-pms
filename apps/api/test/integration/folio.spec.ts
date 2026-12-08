/**
 * Folio and cashiering (T1.4 — FR-05-01/02): the ledger must reconcile with the
 * price snapshot, accept payments, refuse to close with a residual, and resist
 * edits at the grant level. This is the "quadratura" half of the T1 gate.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { bootApp, shutdownApp, type TestApp } from './app';
import { ApiClient } from './index';
import { runAsAppWithTenant } from './setup';
import type { AuditEntryDto } from '@resmart/contracts';

describe('folio and cashiering (FR-05)', () => {
  let testApp: TestApp;
  let client: ApiClient;
  let other: ApiClient;
  let tenantId: string;
  let folioId: string;
  let stayId: string;

  beforeAll(async () => {
    testApp = await bootApp();

    client = new ApiClient(testApp.baseUrl);
    const tenant = await client.createTenant({
      name: 'Hotel Folio',
      timezone: 'Europe/Rome',
      adminEmail: 'folio@e2e.test',
      adminPassword: 'supersecret1',
      adminName: 'Folio Admin'
    });
    expect(tenant.status).toBe(201);
    client.setToken(tenant.data.token);
    tenantId = (await client.raw<{ tenant: { id: string } }>('GET', '/me')).data.tenant.id;

    const room = await client.createRoom({ name: 'Doppia', baseRate: { amount: 10000, currency: 'EUR' } });
    expect(room.status).toBe(201);

    const reservation = await client.createReservation({
      roomId: room.data.id,
      guestName: 'Giulia Folio',
      checkIn: '2026-05-10',
      checkOut: '2026-05-13'
    });
    expect(reservation.status).toBe(201);
    expect(reservation.data.price?.total.amount).toBe(30000);

    const confirmed = await client.updateReservationState(reservation.data.id, { to: 'confirmed', reason: 'confermata al telefono' });
    expect(confirmed.status).toBe(200);

    const stay = await client.raw<{ id: string }>('POST', '/stays', { reservationId: reservation.data.id });
    expect(stay.status).toBe(201);
    stayId = stay.data.id;

    other = new ApiClient(testApp.baseUrl);
    const t2 = await other.createTenant({
      name: 'Hotel Folio B',
      timezone: 'Europe/Rome',
      adminEmail: 'folio-b@e2e.test',
      adminPassword: 'supersecret1',
      adminName: 'B Admin'
    });
    other.setToken(t2.data.token);
  }, 240_000);

  afterAll(async () => {
    await shutdownApp(testApp);
  }, 120_000);

  it('posts the room nights once from the price snapshot and reconciles with it', async () => {
    const folio = await client.openFolio(stayId);
    expect(folio.status).toBe(200);
    expect(folio.data.status).toBe('open');
    expect(folio.data.charges.amount).toBe(30000);
    expect(folio.data.payments.amount).toBe(0);
    expect(folio.data.balance.amount).toBe(30000);
    expect(folio.data.movements.map((m) => m.stayDate)).toEqual(['2026-05-10', '2026-05-11', '2026-05-12']);
    expect(folio.data.movements.every((m) => m.source === 'room_night' && m.type === 'charge')).toBe(true);
    folioId = folio.data.id;

    // Idempotent: opening again neither duplicates the nights nor resets the total.
    const again = await client.openFolio(stayId);
    expect(again.status).toBe(200);
    expect(again.data.id).toBe(folioId);
    expect(again.data.movements).toHaveLength(3);

    const audit = await client.raw<AuditEntryDto[]>('GET', '/audit?entityType=folio&limit=50');
    expect(audit.data.filter((e) => e.action === 'folio.opened')).toHaveLength(1);
  });

  it('accepts a manual charge and refuses to close with a residual', async () => {
    const charge = await client.addFolioMovement(folioId, {
      type: 'charge',
      description: 'Minibar',
      amount: { amount: 550, currency: 'EUR' }
    });
    expect(charge.status).toBe(200);
    expect(charge.data.charges.amount).toBe(30550);
    expect(charge.data.balance.amount).toBe(30550);

    const broken = await client.closeFolio(folioId, 'check-out');
    expect(broken.status).toBe(409);
    expect(ApiClient.errorOf(broken).code).toBe('FOLIO_NOT_BALANCED');

    const wrongCurrency = await client.addFolioMovement(folioId, {
      type: 'payment',
      description: 'Contanti',
      amount: { amount: 100, currency: 'USD' }
    });
    expect(wrongCurrency.status).toBe(409);
    expect(ApiClient.errorOf(wrongCurrency).code).toBe('CURRENCY_MISMATCH');
  });

  it('closes only when payments match the charges, then refuses further postings', async () => {
    const payment = await client.addFolioMovement(folioId, {
      type: 'payment',
      description: 'Carta di credito (sandbox)',
      amount: { amount: 30550, currency: 'EUR' }
    });
    expect(payment.status).toBe(200);
    expect(payment.data.balance.amount).toBe(0);

    const badReason = await client.raw('POST', `/folios/${folioId}/close`, {});
    expect(badReason.status).toBe(422);

    const closed = await client.closeFolio(folioId, 'check-out con saldo zero');
    expect(closed.status).toBe(200);
    expect(closed.data.status).toBe('closed');
    expect(closed.data.balance.amount).toBe(0);

    const again = await client.closeFolio(folioId, 'doppio tentativo');
    expect(again.status).toBe(409);
    expect(ApiClient.errorOf(again).code).toBe('FOLIO_CLOSED');

    const postClosed = await client.addFolioMovement(folioId, {
      type: 'payment',
      description: 'tardivo',
      amount: { amount: 100, currency: 'EUR' }
    });
    expect(postClosed.status).toBe(409);

    const audit = await client.raw<AuditEntryDto[]>('GET', '/audit?entityType=folio&limit=50');
    expect(audit.data.map((e) => e.action)).toContain('folio.payment');
    expect(audit.data.map((e) => e.action)).toContain('folio.closed');
  });

  it('keeps the ledger append-only for the application role', async () => {
    await expect(runAsAppWithTenant('UPDATE folio_movements SET amount_minor = 1', tenantId)).rejects.toThrow(
      /permission denied/i
    );
    await expect(runAsAppWithTenant('DELETE FROM folio_movements', tenantId)).rejects.toThrow(/permission denied/i);

    const folio = await client.folioByStay(stayId);
    expect(folio.data.charges.amount).toBe(30550);
    expect(folio.data.movements).toHaveLength(5); // 3 nights + extra charge + payment
  });

  it('isolates folios between tenants (QA-14)', async () => {
    const foreign = await other.folioByStay(stayId);
    expect(foreign.status).toBe(404);

    const foreignOpen = await other.openFolio(stayId);
    expect(foreignOpen.status).toBe(404);

    const list = await other.listFolios();
    expect(list.data).toEqual([]);
  });
});
