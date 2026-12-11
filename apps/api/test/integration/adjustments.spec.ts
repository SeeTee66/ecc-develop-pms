/**
 * Price adjustments (FR-06-04, non-fiscal perimeter): occupancy supplements,
 * discounts and promotions with explicit conditions.
 *
 * The arithmetic is unit-tested in @resmart/domain. These specs prove the
 * wiring: persistence, RLS isolation, audit, the quote detail matching the
 * total, and the reservation price snapshot keeping the lines it sold.
 * Taxes and statutory rates are out of scope by decision (B.6).
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { bootApp, shutdownApp, type TestApp } from './app';
import { ApiClient } from './index';
import type { AuditEntryDto, RateQuoteDto } from '@resmart/contracts';

const CHECK_IN = '2026-05-10';
const CHECK_OUT = '2026-05-13'; // 3 nights

describe('price adjustments (FR-06-04)', () => {
  let testApp: TestApp;
  let client: ApiClient;
  let roomA: string;
  let tenantB: ApiClient;

  async function newClient(name: string, email: string): Promise<ApiClient> {
    const c = new ApiClient(testApp.baseUrl);
    const tenant = await c.createTenant({
      name,
      timezone: 'Europe/Rome',
      adminEmail: email,
      adminPassword: 'supersecret1',
      adminName: name + ' Admin'
    });
    expect(tenant.status).toBe(201);
    c.setToken(tenant.data.token);
    return c;
  }

  beforeAll(async () => {
    testApp = await bootApp();
    client = await newClient('Hotel Supplementi', 'adjustments@e2e.test');
    const room = await client.createRoom({ name: 'Tripla', baseRate: { amount: 10000, currency: 'EUR' } });
    expect(room.status).toBe(201);
    roomA = room.data.id;
    tenantB = await newClient('Hotel Supplementi B', 'adjustments-b@e2e.test');
  }, 240_000);

  afterAll(async () => {
    await shutdownApp(testApp);
  }, 120_000);

  it('creates an occupancy supplement, lists it and audits the create', async () => {
    const created = await client.createRateAdjustment({
      kind: 'occupancy_supplement',
      name: 'Terzo letto',
      validFrom: '2026-05-01',
      validTo: '2026-05-31',
      includedOccupancy: 2,
      extraPerson: { amount: 3000, currency: 'EUR' },
      maxOccupancy: 4
    });
    expect(created.status).toBe(201);
    expect(created.data.kind).toBe('occupancy_supplement');
    expect(created.data.extraPerson?.amount).toBe(3000);

    const listed = await client.listRateAdjustments();
    expect(listed.status).toBe(200);
    expect(listed.data.map((r) => r.id)).toContain(created.data.id);

    const audit = await client.raw<AuditEntryDto[]>('GET', '/audit?entityType=rate_adjustment');
    expect(audit.status).toBe(200);
    expect(audit.data.some((e) => e.action === 'rate_adjustment.created' && e.entityId === created.data.id)).toBe(true);
  });

  it('charges the supplement per extra person and night, and the total equals the detail', async () => {
    const two = await client.quoteRates(roomA, CHECK_IN, CHECK_OUT, 2);
    expect(two.status).toBe(200);
    expect(two.data.adjustments).toHaveLength(0);
    expect(two.data.total.amount).toBe(30000);

    const three = await client.quoteRates(roomA, CHECK_IN, CHECK_OUT, 3);
    expect(three.status).toBe(200);
    expect(three.data.subtotal.amount).toBe(30000);
    expect(three.data.adjustments).toHaveLength(1);
    const line = three.data.adjustments[0];
    expect(line.kind).toBe('occupancy_supplement');
    expect(line.nights).toBe(3);
    expect(line.amount.amount).toBe(9000); // 1 extra x 30 EUR x 3 nights
    expect(three.data.total.amount).toBe(39000);
    expect(three.data.total.amount).toBe(three.data.subtotal.amount + line.amount.amount);
  });

  it('applies a percentage promotion only when its minimum stay is met', async () => {
    const promo = await client.createRateAdjustment({
      kind: 'discount',
      name: 'Lunga permanenza 10%',
      validFrom: '2026-05-01',
      validTo: '2026-05-31',
      minNights: 3,
      percent: 10
    });
    expect(promo.status).toBe(201);

    const quote: RateQuoteDto = (await client.quoteRates(roomA, CHECK_IN, CHECK_OUT, 2)).data;
    const line = quote.adjustments.find((a) => a.adjustmentId === promo.data.id);
    expect(line).toBeDefined();
    expect(line?.percent).toBe(10);
    expect(line?.amount.amount).toBe(-3000); // 10% of 30.000
    expect(quote.total.amount).toBe(quote.subtotal.amount + quote.adjustments.reduce((s, a) => s + a.amount.amount, 0));

    // Two nights do not satisfy minNights: the promo must not apply.
    const short = await client.quoteRates(roomA, '2026-05-10', '2026-05-12', 2);
    expect(short.status).toBe(200);
    expect(short.data.adjustments.some((a) => a.adjustmentId === promo.data.id)).toBe(false);

    const retired = await client.deactivateRateAdjustment(promo.data.id, 'fine promozione');
    expect(retired.status).toBe(200);
    const after = await client.quoteRates(roomA, CHECK_IN, CHECK_OUT, 2);
    expect(after.data.adjustments.some((a) => a.adjustmentId === promo.data.id)).toBe(false);
  });

  it('snapshots the applied lines on the reservation and returns the same detail', async () => {
    const created = await client.createReservation({
      roomId: roomA,
      checkIn: CHECK_IN,
      checkOut: CHECK_OUT,
      guestName: 'Ospite Supplemento',
      occupancy: 3
    });
    expect(created.status).toBe(201);
    expect(created.data.price.total.amount).toBe(39000);

    const price = await client.raw<{ subtotal: { amount: number }; adjustments: { amount: { amount: number } }[]; total: { amount: number } }>(
      'GET',
      '/reservations/' + created.data.id + '/price'
    );
    expect(price.status).toBe(200);
    expect(price.data.subtotal.amount).toBe(30000);
    expect(price.data.adjustments).toHaveLength(1);
    const sum = price.data.subtotal.amount + price.data.adjustments.reduce((s, a) => s + a.amount.amount, 0);
    expect(price.data.total.amount).toBe(sum);
  });

  it('isolates adjustments across tenants', async () => {
    const roomB = await tenantB.createRoom({ name: 'Doppia B', baseRate: { amount: 12000, currency: 'EUR' } });
    expect(roomB.status).toBe(201);
    const list = await tenantB.listRateAdjustments();
    expect(list.status).toBe(200);
    expect(list.data).toHaveLength(0);
    const quote = await tenantB.quoteRates(roomB.data.id, CHECK_IN, CHECK_OUT, 4);
    expect(quote.status).toBe(200);
    expect(quote.data.adjustments).toHaveLength(0);
    expect(quote.data.total.amount).toBe(36000);
  });

  it('rejects an ambiguous discount and an invalid occupancy request', async () => {
    const ambiguous = await client.createRateAdjustment({
      kind: 'discount',
      name: 'Doppio sconto',
      validFrom: '2026-05-01',
      validTo: '2026-05-31',
      percent: 10,
      amount: { amount: 500, currency: 'EUR' }
    });
    expect(ambiguous.status).toBe(422);

    const badOccupancy = await client.quoteRates(roomA, CHECK_IN, CHECK_OUT, 0);
    expect(badOccupancy.status).toBe(422);
  });
});
