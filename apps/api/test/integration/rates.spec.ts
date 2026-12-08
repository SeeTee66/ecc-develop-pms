/**
 * Rate plans and deterministic quotes (T1 — FR-06-01/02/05, spec §4.06).
 *
 * The arithmetic is unit-tested in @resmart/domain; these specs prove the
 * wiring: persistence, RLS isolation, audit, precedence across API boundaries
 * and the refusal of an unresolvable configuration.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { bootApp, shutdownApp, type TestApp } from './app';
import { ApiClient } from './index';
import type { AuditEntryDto } from '@resmart/contracts';

const MAY = { from: '2026-05-01', to: '2026-06-01' };
const CHECK_IN = '2026-05-10';
const CHECK_OUT = '2026-05-13';

describe('rates (FR-06)', () => {
  let testApp: TestApp;
  let client: ApiClient;
  let roomA: string;
  let roomB: string;
  let tenantB: ApiClient;

  async function newClient(name: string, email: string, password: string): Promise<ApiClient> {
    const c = new ApiClient(testApp.baseUrl);
    const tenant = await c.createTenant({
      name,
      timezone: 'Europe/Rome',
      adminEmail: email,
      adminPassword: password,
      adminName: `${name} Admin`
    });
    expect(tenant.status).toBe(201);
    c.setToken(tenant.data.token);
    return c;
  }

  beforeAll(async () => {
    testApp = await bootApp();
    client = await newClient('Hotel Rates', 'rates@e2e.test', 'supersecret1');

    const a = await client.createRoom({ name: 'Doppia', baseRate: { amount: 10000, currency: 'EUR' } });
    const b = await client.createRoom({ name: 'Suite', baseRate: { amount: 15000, currency: 'EUR' } });
    expect(a.status).toBe(201);
    expect(b.status).toBe(201);
    roomA = a.data.id;
    roomB = b.data.id;

    tenantB = await newClient('Hotel Rates B', 'rates-b@e2e.test', 'supersecret1');
  }, 240_000);

  afterAll(async () => {
    await shutdownApp(testApp);
  }, 120_000);

  it('creates a property-wide plan and logs it in the audit trail', async () => {
    const created = await client.createRatePlan({
      name: 'Maggio intero',
      amount: { amount: 12000, currency: 'EUR' },
      validFrom: MAY.from,
      validTo: MAY.to
    });
    expect(created.status).toBe(201);
    expect(created.data.amount.amount).toBe(12000);
    expect(created.data.roomId).toBeNull();

    const list = await client.listRates();
    expect(list.status).toBe(200);
    expect(list.data.map((p) => p.id)).toContain(created.data.id);

    const audit = await client.raw<AuditEntryDto[]>('GET', '/audit?entityType=rate_plan&limit=100');
    expect(audit.data.map((e) => e.action)).toContain('rate_plan.created');
  });

  it('quotes deterministically, night by night, with a base-rate fallback outside the window', async () => {
    const before = await client.quoteRates(roomA, '2026-04-29', '2026-05-02');
    expect(before.status).toBe(200);
    expect(before.data.nights.map((n) => n.amount.amount)).toEqual([10000, 10000, 12000]);
    expect(before.data.total.amount).toBe(32000);

    const first = await client.quoteRates(roomA, CHECK_IN, CHECK_OUT);
    const second = await client.quoteRates(roomA, CHECK_IN, CHECK_OUT);
    expect(first.status).toBe(200);
    expect(second.data).toEqual(first.data); // same conditions → same result (FR-06-01)
    expect(first.data.total.amount).toBe(36000);
  });

  it('lets a room-specific plan beat the property-wide plan and leaves the other room alone', async () => {
    const specific = await client.createRatePlan({
      name: 'Doppia maggio',
      roomId: roomA,
      amount: { amount: 20000, currency: 'EUR' },
      validFrom: MAY.from,
      validTo: MAY.to,
      priority: 0
    });
    expect(specific.status).toBe(201);

    const quoteA = await client.quoteRates(roomA, CHECK_IN, CHECK_OUT);
    expect(quoteA.data.nights.every((n) => n.amount.amount === 20000)).toBe(true);
    expect(quoteA.data.nights.every((n) => n.planId === specific.data.id)).toBe(true);

    const quoteB = await client.quoteRates(roomB, CHECK_IN, CHECK_OUT);
    expect(quoteB.data.nights.every((n) => n.amount.amount === 12000)).toBe(true);
  });

  it('resolves overlaps by priority and refuses an unresolved conflict (FR-06-05)', async () => {
    const high = await client.createRatePlan({
      name: 'Maggio premium',
      amount: { amount: 13000, currency: 'EUR' },
      validFrom: MAY.from,
      validTo: MAY.to,
      priority: 5
    });
    expect(high.status).toBe(201);

    const quoteB = await client.quoteRates(roomB, CHECK_IN, CHECK_OUT);
    expect(quoteB.data.nights.every((n) => n.amount.amount === 13000)).toBe(true);

    const twin = await client.createRatePlan({
      name: 'Maggio gemello',
      amount: { amount: 14000, currency: 'EUR' },
      validFrom: MAY.from,
      validTo: MAY.to,
      priority: 5
    });
    expect(twin.status).toBe(201);

    const ambiguous = await client.quoteRates(roomB, CHECK_IN, CHECK_OUT);
    expect(ambiguous.status).toBe(409);
    expect(ApiClient.errorOf(ambiguous).code).toBe('RATE_PLAN_AMBIGUOUS');

    await client.deactivateRate(twin.data.id, 'configurazione duplicata');
    const resolved = await client.quoteRates(roomB, CHECK_IN, CHECK_OUT);
    expect(resolved.status).toBe(200);
    expect(resolved.data.nights.every((n) => n.amount.amount === 13000)).toBe(true);
  });

  it('honours day-of-week filters and min/max bounds', async () => {
    const weekend = await client.createRatePlan({
      name: 'Weekend giugno',
      amount: { amount: 30000, currency: 'EUR' },
      validFrom: '2026-06-01',
      validTo: '2026-06-30',
      daysOfWeek: [0, 6],
      priority: 10
    });
    expect(weekend.status).toBe(201);

    // 2026-06-06 is a Saturday, 2026-06-07 a Sunday, 2026-06-08 a Monday.
    const quote = await client.quoteRates(roomB, '2026-06-06', '2026-06-09');
    expect(quote.data.nights.map((n) => n.amount.amount)).toEqual([30000, 30000, 15000]);

    const bounded = await client.createRatePlan({
      name: 'Bassa con minimo',
      roomId: roomB,
      amount: { amount: 5000, currency: 'EUR' },
      minRate: { amount: 9000, currency: 'EUR' },
      maxRate: { amount: 11000, currency: 'EUR' },
      validFrom: MAY.from,
      validTo: MAY.to,
      priority: 100
    });
    expect(bounded.status).toBe(201);
    const clamped = await client.quoteRates(roomB, CHECK_IN, CHECK_OUT);
    expect(clamped.data.nights.every((n) => n.amount.amount === 9000)).toBe(true);
  });

  it('rejects invalid plans instead of storing them', async () => {
    const zero = await client.createRatePlan({
      name: 'Zero',
      amount: { amount: 0, currency: 'EUR' },
      validFrom: MAY.from,
      validTo: MAY.to
    });
    expect(zero.status).toBe(409);
    expect(ApiClient.errorOf(zero).code).toBe('INVALID_RATE');

    const inverted = await client.createRatePlan({
      name: 'Invertita',
      amount: { amount: 1000, currency: 'EUR' },
      validFrom: '2026-06-01',
      validTo: '2026-05-01'
    });
    expect(inverted.status).toBe(422);

    const wrongCurrency = await client.createRatePlan({
      name: 'Dollari',
      roomId: roomA,
      amount: { amount: 100, currency: 'USD' },
      validFrom: MAY.from,
      validTo: MAY.to
    });
    expect(wrongCurrency.status).toBe(409);
    expect(ApiClient.errorOf(wrongCurrency).code).toBe('CURRENCY_MISMATCH');
  });

  it('requires a reason to deactivate and keeps the history visible', async () => {
    const created = await client.createRatePlan({
      name: 'Da ritirare',
      amount: { amount: 25000, currency: 'EUR' },
      validFrom: '2026-07-01',
      validTo: '2026-07-31'
    });
    expect(created.status).toBe(201);

    const noReason = await client.raw('POST', `/rates/${created.data.id}/deactivate`, {});
    expect(noReason.status).toBe(422);

    const ok = await client.deactivateRate(created.data.id, 'tariffa non più valida');
    expect(ok.status).toBe(200);
    expect(ok.data.id).toBe(created.data.id);

    const active = await client.listRates();
    expect(active.data.map((p) => p.id)).not.toContain(created.data.id);
    const all = await client.listRates(true);
    expect(all.data.map((p) => p.id)).toContain(created.data.id);
  });

  it('isolates plans and quotes between tenants (QA-14)', async () => {
    const bRoom = await tenantB.createRoom({ name: 'Doppia B', baseRate: { amount: 8000, currency: 'EUR' } });
    expect(bRoom.status).toBe(201);

    const bPlans = await tenantB.listRates();
    expect(bPlans.status).toBe(200);
    expect(bPlans.data).toEqual([]); // none of tenant A's plans leak

    const bQuoteOnA = await tenantB.quoteRates(roomA, CHECK_IN, CHECK_OUT);
    expect(bQuoteOnA.status).toBe(404);

    const aQuoteOnB = await client.quoteRates(bRoom.data.id, CHECK_IN, CHECK_OUT);
    expect(aQuoteOnB.status).toBe(404);
  });
});
