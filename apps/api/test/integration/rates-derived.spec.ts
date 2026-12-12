/**
 * Derived rate plans (FR-06-02): fixed/percentage differences, rounding and
 * min/max bounds, resolved by the single quote loader. The domain arithmetic
 * is unit-tested; this spec proves persistence, validation, the wire format
 * and that a base plan cannot be retired while derivations depend on it.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { bootApp, shutdownApp, type TestApp } from './app';
import { ApiClient } from './index';

const CHECK_IN = '2026-09-10';
const CHECK_OUT = '2026-09-12';

describe('derived rate plans (FR-06-02)', () => {
  let testApp: TestApp;
  let client: ApiClient;
  let room: string;
  let tenantB: ApiClient;

  async function newClient(name: string, email: string): Promise<ApiClient> {
    const c = new ApiClient(testApp.baseUrl);
    const tenant = await c.createTenant({ name, timezone: 'Europe/Rome', adminEmail: email, adminPassword: 'supersecret1', adminName: name + ' Admin' });
    expect(tenant.status).toBe(201);
    c.setToken(tenant.data.token);
    return c;
  }

  beforeAll(async () => {
    testApp = await bootApp();
    client = await newClient('Hotel Derivato', 'derived@e2e.test');
    const created = await client.createRoom({ name: 'Doppia', baseRate: { amount: 10000, currency: 'EUR' } });
    expect(created.status).toBe(201);
    room = created.data.id;
    tenantB = await newClient('Hotel Derivato B', 'derived-b@e2e.test');
  }, 240_000);

  afterAll(async () => {
    await shutdownApp(testApp);
  }, 120_000);

  it('quotes a fixed derivation on top of its base plan', async () => {
    const base = await client.createRatePlan({ name: 'Base settembre', roomId: room, amount: { amount: 10000, currency: 'EUR' }, validFrom: '2026-09-01', validTo: '2026-09-30' });
    expect(base.status).toBe(201);
    expect(base.data.amount?.amount).toBe(10000);
    expect(base.data.derivation).toBeNull();

    const derived = await client.createRatePlan({ name: 'Base piu 20 EUR', roomId: room, derivation: { basePlanId: base.data.id, kind: 'fixed', value: 2000, rounding: 'none' }, validFrom: '2026-09-01', validTo: '2026-09-30', priority: 5 });
    expect(derived.status).toBe(201);
    expect(derived.data.amount).toBeNull();
    expect(derived.data.derivation?.kind).toBe('fixed');
    expect(derived.data.derivation?.value).toBe(2000);

    const quote = await client.quoteRates(room, CHECK_IN, CHECK_OUT);
    expect(quote.status).toBe(200);
    expect(quote.data.nights.map((n) => n.amount.amount)).toEqual([12000, 12000]);
    expect(quote.data.nights.every((n) => n.planId === derived.data.id)).toBe(true);
  });

  it('applies a percentage and the configured rounding mode', async () => {
    const base = await client.createRatePlan({ name: 'Base 10001', amount: { amount: 10001, currency: 'EUR' }, validFrom: '2026-10-01', validTo: '2026-10-31', priority: 10 });
    expect(base.status).toBe(201);
    const up = await client.createRatePlan({ name: 'Cinque per cento eccesso', derivation: { basePlanId: base.data.id, kind: 'percent', value: 5, rounding: 'up' }, validFrom: '2026-10-01', validTo: '2026-10-31', priority: 20 });
    expect(up.status).toBe(201);
    const quote = await client.quoteRates(room, '2026-10-10', '2026-10-12');
    expect(quote.status).toBe(200);
    // 10001 + 5% = 10501.05 -> per eccesso 10502
    expect(quote.data.nights.map((n) => n.amount.amount)).toEqual([10502, 10502]);
    await client.deactivateRate(up.data.id, 'fine test arrotondamento');
  });

  it('clamps a derived amount to its own min/max and resolves chains', async () => {
    const base = await client.createRatePlan({ name: 'Base novembre', amount: { amount: 10000, currency: 'EUR' }, validFrom: '2026-11-01', validTo: '2026-11-30' });
    expect(base.status).toBe(201);
    const mid = await client.createRatePlan({ name: 'Intermedio piu 10 per cento', derivation: { basePlanId: base.data.id, kind: 'percent', value: 10, rounding: 'none' }, validFrom: '2026-11-01', validTo: '2026-11-30', priority: 5 });
    expect(mid.status).toBe(201);
    const top = await client.createRatePlan({ name: 'Catena piu 50 EUR con tetto', derivation: { basePlanId: mid.data.id, kind: 'fixed', value: 5000, rounding: 'none' }, validFrom: '2026-11-01', validTo: '2026-11-30', priority: 10, maxRate: { amount: 16000, currency: 'EUR' } });
    expect(top.status).toBe(201);
    const quote = await client.quoteRates(room, '2026-11-10', '2026-11-12');
    expect(quote.status).toBe(200);
    // 10000 -> 11000 -> 16000 con tetto a 16000
    expect(quote.data.nights.map((n) => n.amount.amount)).toEqual([16000, 16000]);
    await client.deactivateRate(top.data.id, 'fine test catena');
    await client.deactivateRate(mid.data.id, 'fine test catena');
  });

  it('rejects incoherent derivation requests instead of storing them', async () => {
    const base = await client.createRatePlan({ name: 'Base dicembre', amount: { amount: 10000, currency: 'EUR' }, validFrom: '2026-12-01', validTo: '2026-12-31' });
    expect(base.status).toBe(201);

    const both = await client.createRatePlan({ name: 'Doppia fonte', amount: { amount: 9000, currency: 'EUR' }, derivation: { basePlanId: base.data.id, kind: 'fixed', value: 100, rounding: 'none' }, validFrom: '2026-12-01', validTo: '2026-12-31' });
    expect(both.status).toBe(422);

    const neither = await client.createRatePlan({ name: 'Senza fonte', validFrom: '2026-12-01', validTo: '2026-12-31' });
    expect(neither.status).toBe(422);

    const outOfRange = await client.createRatePlan({ name: 'Percentuale impossibile', derivation: { basePlanId: base.data.id, kind: 'percent', value: -200, rounding: 'none' }, validFrom: '2026-12-01', validTo: '2026-12-31' });
    expect(outOfRange.status).toBe(409);
    expect(ApiClient.errorOf(outOfRange).code).toBe('INVALID_RATE');

    const unknownBase = await client.createRatePlan({ name: 'Base fantasma', derivation: { basePlanId: '00000000-0000-4000-8000-000000000000', kind: 'fixed', value: 100, rounding: 'none' }, validFrom: '2026-12-01', validTo: '2026-12-31' });
    expect(unknownBase.status).toBe(404);

    const otherTenantBase = await tenantB.createRatePlan({ name: 'Furto base', derivation: { basePlanId: base.data.id, kind: 'fixed', value: 100, rounding: 'none' }, validFrom: '2026-12-01', validTo: '2026-12-31' });
    expect(otherTenantBase.status).toBe(404);
  });

  it('refuses to retire a base plan that active derivations still depend on', async () => {
    const base = await client.createRatePlan({ name: 'Base gennaio', amount: { amount: 9000, currency: 'EUR' }, validFrom: '2027-01-01', validTo: '2027-01-31' });
    expect(base.status).toBe(201);
    const derived = await client.createRatePlan({ name: 'Derivato gennaio', derivation: { basePlanId: base.data.id, kind: 'percent', value: -10, rounding: 'none' }, validFrom: '2027-01-01', validTo: '2027-01-31', priority: 5 });
    expect(derived.status).toBe(201);

    const blocked = await client.deactivateRate(base.data.id, 'tentativo prematuro');
    expect(blocked.status).toBe(409);
    expect(ApiClient.errorOf(blocked).code).toBe('RATE_PLAN_IN_USE');

    await client.deactivateRate(derived.data.id, 'derivato non serve piu');
    const ok = await client.deactivateRate(base.data.id, 'ora nessun derivato attivo');
    expect(ok.status).toBe(200);
  });
});
