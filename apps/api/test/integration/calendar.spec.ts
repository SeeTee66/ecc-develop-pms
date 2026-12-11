/**
 * Calendar batch editing (FR-06-06): change prices and restrictions over a date
 * range with a preview, a before/after comparison and per-night outcomes.
 *
 * The point of these specs is the promise the product makes: the comparison is
 * what gets written (token + PREVIEW_STALE), the calendar layer wins over plans
 * and its removal restores them, every write is audited, and a batch never
 * claims an external channel was synchronised.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { bootApp, shutdownApp, type TestApp } from './app';
import { ApiClient } from './index';
import type { AuditEntryDto, MeDto } from '@resmart/contracts';

function addDays(iso: string, days: number): string {
  const d = new Date(`${iso}T00:00:00.000Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

describe('calendar batch editing (FR-06-06)', () => {
  let testApp: TestApp;
  let client: ApiClient;
  let other: ApiClient;
  let me: MeDto;
  let roomId: string;
  let roomB: string;

  beforeAll(async () => {
    testApp = await bootApp();

    const bootstrap = new ApiClient(testApp.baseUrl);
    const tenant = await bootstrap.createTenant({
      name: 'Hotel Calendario',
      timezone: 'Europe/Rome',
      adminEmail: 'calendar@e2e.test',
      adminPassword: 'supersecret1',
      adminName: 'Calendario Admin'
    });
    expect(tenant.status).toBe(201);
    bootstrap.setToken(tenant.data.token);
    client = bootstrap;

    me = (await client.raw<MeDto>('GET', '/me')).data;

    const a = await client.createRoom({ name: 'Doppia Calendario', baseRate: { amount: 12000, currency: 'EUR' } });
    const b = await client.createRoom({ name: 'Singola Calendario', baseRate: { amount: 9000, currency: 'EUR' } });
    expect(a.status).toBe(201);
    expect(b.status).toBe(201);
    roomId = a.data.id;
    roomB = b.data.id;

    const second = new ApiClient(testApp.baseUrl);
    const tenantB = await second.createTenant({
      name: 'Hotel Calendario B',
      timezone: 'Europe/Rome',
      adminEmail: 'calendar-b@e2e.test',
      adminPassword: 'supersecret1',
      adminName: 'Calendario B Admin'
    });
    expect(tenantB.status).toBe(201);
    second.setToken(tenantB.data.token);
    other = second;
  }, 240_000);

  afterAll(async () => {
    await shutdownApp(testApp);
  }, 120_000);

  it('previews an absolute price for a room, applies exactly what it showed, and audits the batch', async () => {
    const start = addDays(me.tenant.businessDate, 20);
    const end = addDays(me.tenant.businessDate, 22);

    const preview = await client.previewCalendar({
      roomId,
      dateFrom: start,
      dateTo: end,
      price: { kind: 'set', amount: { amount: 18000, currency: 'EUR' } }
    });
    expect(preview.status).toBe(200);
    expect(preview.data.price).not.toBeNull();
    expect(preview.data.price?.summary).toMatchObject({ create: 3, update: 0, remove: 0, skipped: 0 });
    expect(preview.data.price?.nights.map((n) => n.date)).toEqual([start, addDays(start, 1), addDays(start, 2)]);
    // Base 12000 for three nights, proposed 18000 each: +18000 total.
    expect(preview.data.price?.totalDelta.amount).toBe(18000);
    expect(preview.data.price?.nights[0]?.currentAmount?.amount).toBe(12000);
    expect(preview.data.price?.nights[0]?.delta?.amount).toBe(6000);
    expect(preview.data.channels.externalSynced).toBe(false);
    expect(preview.data.span).toMatchObject({ from: start, to: end, days: 3 });

    const applied = await client.applyCalendar({
      roomId,
      dateFrom: start,
      dateTo: end,
      price: { kind: 'set', amount: { amount: 18000, currency: 'EUR' } },
      previewToken: preview.data.previewToken,
      reason: 'alta stagione'
    });
    expect(applied.status).toBe(200);
    expect(applied.data.priceRowsWritten).toBe(3);
    expect(applied.data.restrictionRowsWritten).toBe(0);
    expect(applied.data.preview.previewToken).toBe(preview.data.previewToken);

    const rows = await client.listCalendarRates(start, end, roomId);
    expect(rows.status).toBe(200);
    expect(rows.data).toHaveLength(3);
    expect(rows.data.every((r) => r.amount.amount === 18000)).toBe(true);

    const quote = await client.quoteRates(roomId, start, addDays(start, 2));
    expect(quote.status).toBe(200);
    expect(quote.data.total.amount).toBe(36000);
    expect(quote.data.nights.every((n) => n.source === 'calendar' && n.calendarScope === 'room')).toBe(true);
    expect(quote.data.nights.every((n) => n.planId === null)).toBe(true);

    const audit = await client.raw<AuditEntryDto[]>('GET', '/audit?entityType=calendar_batch&limit=50');
    expect(audit.status).toBe(200);
    expect(audit.data.map((e) => e.action)).toContain('calendar_batch.applied');
    expect(audit.data[0]?.reason).toBe('alta stagione');

    // Housekeeping: the other room was not touched by a room-scoped batch.
    const otherQuote = await client.quoteRates(roomB, start, addDays(start, 1));
    expect(otherQuote.data.nights[0]?.amount.amount).toBe(9000);
    expect(otherQuote.data.nights[0]?.source).toBe('base');
  });

  it('refuses to apply a preview whose calendar moved (PREVIEW_STALE)', async () => {
    const start = addDays(me.tenant.businessDate, 30);
    const end = addDays(me.tenant.businessDate, 31);

    const preview = await client.previewCalendar({
      roomId,
      dateFrom: start,
      dateTo: end,
      price: { kind: 'set', amount: { amount: 15000, currency: 'EUR' } }
    });
    expect(preview.status).toBe(200);

    const first = await client.applyCalendar({
      roomId,
      dateFrom: start,
      dateTo: end,
      price: { kind: 'set', amount: { amount: 15000, currency: 'EUR' } },
      previewToken: preview.data.previewToken,
      reason: 'prima scrittura'
    });
    expect(first.status).toBe(200);

    // The same token no longer describes the calendar: the layer now holds a
    // row the preview did not see, so a replay must be refused, not reapplied.
    const stale = await client.applyCalendar({
      roomId,
      dateFrom: start,
      dateTo: end,
      price: { kind: 'set', amount: { amount: 15000, currency: 'EUR' } },
      previewToken: preview.data.previewToken,
      reason: 'seconda scrittura'
    });
    expect(stale.status).toBe(409);
    expect(ApiClient.errorOf(stale).code).toBe('PREVIEW_STALE');

    const quote = await client.quoteRates(roomId, start, addDays(start, 1));
    expect(quote.data.nights[0]?.amount.amount).toBe(15000);
  });

  it('grows an existing price by a percent and removes the override to restore the plan', async () => {
    const start = addDays(me.tenant.businessDate, 40);

    const plan = await client.createRatePlan({
      name: 'Piano calendario',
      roomId,
      amount: { amount: 10000, currency: 'EUR' },
      validFrom: addDays(start, -5),
      validTo: addDays(start, 30),
      priority: 0
    });
    expect(plan.status).toBe(201);

    const percent = await client.previewCalendar({
      roomId,
      dateFrom: start,
      dateTo: start,
      price: { kind: 'percent', deltaPct: 15 }
    });
    expect(percent.status).toBe(200);
    // 15% on the plan price (10000): 11500, and the source before the batch is the plan.
    expect(percent.data.price?.nights[0]?.currentAmount?.amount).toBe(10000);
    expect(percent.data.price?.nights[0]?.overrideAfter?.amount).toBe(11500);
    expect(percent.data.price?.nights[0]?.action).toBe('create');

    const applied = await client.applyCalendar({
      roomId,
      dateFrom: start,
      dateTo: start,
      price: { kind: 'percent', deltaPct: 15 },
      previewToken: percent.data.previewToken,
      reason: 'incremento pickup'
    });
    expect(applied.status).toBe(200);

    const quoted = await client.quoteRates(roomId, start, addDays(start, 1));
    expect(quoted.data.nights[0]?.amount.amount).toBe(11500);
    expect(quoted.data.nights[0]?.source).toBe('calendar');

    // Second percent run grows from the override (11500 -> 12650), not the plan.
    const second = await client.previewCalendar({
      roomId,
      dateFrom: start,
      dateTo: start,
      price: { kind: 'percent', deltaPct: 10 }
    });
    expect(second.data.price?.nights[0]?.action).toBe('update');
    expect(second.data.price?.nights[0]?.overrideAfter?.amount).toBe(12650);

    const removed = await client.applyCalendar({
      roomId,
      dateFrom: start,
      dateTo: start,
      price: { kind: 'remove' },
      previewToken: (await client.previewCalendar({ roomId, dateFrom: start, dateTo: start, price: { kind: 'remove' } })).data
        .previewToken,
      reason: 'ripristino piano'
    });
    expect(removed.status).toBe(200);
    expect(removed.data.priceRowsWritten).toBe(1);

    const restored = await client.quoteRates(roomId, start, addDays(start, 1));
    expect(restored.data.nights[0]?.amount.amount).toBe(10000);
    expect(restored.data.nights[0]?.source).toBe('plan');
    expect(restored.data.nights[0]?.planId).toBe(plan.data.id);
  });

  it('refuses a percent change on a property scope and a currency it cannot honour', async () => {
    const start = addDays(me.tenant.businessDate, 50);

    const percent = await client.previewCalendar({
      roomId: null,
      dateFrom: start,
      dateTo: start,
      price: { kind: 'percent', deltaPct: 10 }
    });
    expect(percent.status).toBe(409);
    expect(ApiClient.errorOf(percent).code).toBe('BATCH_SCOPE_UNSUPPORTED');

    const currency = await client.previewCalendar({
      roomId,
      dateFrom: start,
      dateTo: start,
      price: { kind: 'set', amount: { amount: 10000, currency: 'USD' } }
    });
    expect(currency.status).toBe(409);
    expect(ApiClient.errorOf(currency).code).toBe('CURRENCY_MISMATCH');
  });

  it('changes stay restrictions over a range per channel, blocks the stay, then removes them', async () => {
    const start = addDays(me.tenant.businessDate, 60);
    const end = addDays(start, 2);

    const preview = await client.previewCalendar({
      roomId: null,
      dateFrom: start,
      dateTo: end,
      restrictions: { kind: 'set', channel: 'booking_engine', stopSell: true, minStay: 2 }
    });
    expect(preview.status).toBe(200);
    expect(preview.data.restrictions?.summary).toMatchObject({ create: 3, update: 0 });
    expect(preview.data.restrictions?.rows[0]?.channel).toBe('booking_engine');
    expect(preview.data.restrictions?.rows[0]?.after).toMatchObject({ stopSell: true, minStay: 2 });
    // Only the internal channel scope changes; no external channel is claimed.
    expect(preview.data.channels.applied).toEqual(['booking_engine']);
    expect(preview.data.channels.externalSynced).toBe(false);

    const applied = await client.applyCalendar({
      roomId: null,
      dateFrom: start,
      dateTo: end,
      restrictions: { kind: 'set', channel: 'booking_engine', stopSell: true, minStay: 2 },
      previewToken: preview.data.previewToken,
      reason: 'chiusura canale OTA'
    });
    expect(applied.status).toBe(200);
    expect(applied.data.restrictionRowsWritten).toBe(3);

    const rows = await client.listRestrictions(start, end);
    expect(rows.data.filter((r) => r.channel === 'booking_engine')).toHaveLength(3);
    expect(rows.data.every((r) => r.roomId === null && r.stopSell)).toBe(true);

    // The direct channel is untouched by a booking_engine rule.
    const direct = await client.checkRestrictions(roomId, start, addDays(start, 2), 'direct');
    expect(direct.data.sellable).toBe(true);
    const engine = await client.checkRestrictions(roomId, start, addDays(start, 2), 'booking_engine');
    expect(engine.data.sellable).toBe(false);
    expect(engine.data.violations.map((v) => v.code)).toContain('STOP_SELL');

    // A merge keeps the untouched fields, and removal restores the channel.
    const mergePreview = await client.previewCalendar({
      roomId: null,
      dateFrom: start,
      dateTo: start,
      restrictions: { kind: 'set', channel: 'booking_engine', minStay: 3 }
    });
    expect(mergePreview.data.restrictions?.rows[0]?.action).toBe('update');
    expect(mergePreview.data.restrictions?.rows[0]?.after).toMatchObject({ stopSell: true, minStay: 3 });

    const removal = await client.previewCalendar({
      roomId: null,
      dateFrom: start,
      dateTo: end,
      restrictions: { kind: 'remove', channel: 'booking_engine' }
    });
    expect(removal.data.restrictions?.summary).toMatchObject({ remove: 3 });

    const removed = await client.applyCalendar({
      roomId: null,
      dateFrom: start,
      dateTo: end,
      restrictions: { kind: 'remove', channel: 'booking_engine' },
      previewToken: removal.data.previewToken,
      reason: 'riapertura canale'
    });
    expect(removed.status).toBe(200);

    const after = await client.checkRestrictions(roomId, start, addDays(start, 2), 'booking_engine');
    expect(after.data.sellable).toBe(true);
  });

  it('validates the batch envelope: bounded range, known room, at least one change', async () => {
    const start = addDays(me.tenant.businessDate, 70);

    const tooLong = await client.previewCalendar({
      roomId,
      dateFrom: start,
      dateTo: addDays(start, 200),
      price: { kind: 'set', amount: { amount: 10000, currency: 'EUR' } }
    });
    expect(tooLong.status).toBe(409);
    expect(ApiClient.errorOf(tooLong).code).toBe('BATCH_RANGE_TOO_LARGE');

    const empty = await client.previewCalendar({ roomId, dateFrom: start, dateTo: addDays(start, 1) });
    expect(empty.status).toBe(422);

    const unknownRoom = await client.previewCalendar({
      roomId: '00000000-0000-0000-0000-000000000000',
      dateFrom: start,
      dateTo: start,
      price: { kind: 'set', amount: { amount: 10000, currency: 'EUR' } }
    });
    expect(unknownRoom.status).toBe(404);

    const inverted = await client.previewCalendar({
      roomId,
      dateFrom: addDays(start, 2),
      dateTo: start,
      price: { kind: 'set', amount: { amount: 10000, currency: 'EUR' } }
    });
    expect(inverted.status).toBe(422);
  });

  it('is tenant-scoped: another tenant sees no calendar rows and keeps its own prices', async () => {
    const start = addDays(me.tenant.businessDate, 80);

    const applied = await client.applyCalendarFromPreview(
      { roomId, dateFrom: start, dateTo: start, price: { kind: 'set', amount: { amount: 25000, currency: 'EUR' } } },
      'test isolamento'
    );
    expect(applied.applied?.status).toBe(200);

    const foreign = await other.createRoom({ name: 'Doppia Calendario B', baseRate: { amount: 11000, currency: 'EUR' } });
    expect(foreign.status).toBe(201);

    const foreignRows = await other.listCalendarRates(start, start, foreign.data.id);
    expect(foreignRows.status).toBe(200);
    expect(foreignRows.data).toHaveLength(0);

    const foreignQuote = await other.quoteRates(foreign.data.id, start, addDays(start, 1));
    expect(foreignQuote.data.nights[0]?.amount.amount).toBe(11000);
    expect(foreignQuote.data.nights[0]?.source).toBe('base');

    const ownQuote = await client.quoteRates(roomId, start, addDays(start, 1));
    expect(ownQuote.data.nights[0]?.amount.amount).toBe(25000);
  });

  it('skips filtered weekdays and reports them instead of writing', async () => {
    const start = addDays(me.tenant.businessDate, 90); // 3 consecutive days
    const end = addDays(start, 2);

    const preview = await client.previewCalendar({
      roomId,
      dateFrom: start,
      dateTo: end,
      daysOfWeek: [1], // Monday only
      price: { kind: 'set', amount: { amount: 14000, currency: 'EUR' } }
    });
    expect(preview.status).toBe(200);
    const skipped = preview.data.price?.nights.filter((n) => n.action === 'skipped') ?? [];
    const written = preview.data.price?.nights.filter((n) => n.action === 'create') ?? [];
    expect(skipped.length + written.length).toBe(3);
    expect(skipped.every((n) => n.reason === 'day_of_week')).toBe(true);

    const applied = await client.applyCalendar({
      roomId,
      dateFrom: start,
      dateTo: end,
      daysOfWeek: [1],
      price: { kind: 'set', amount: { amount: 14000, currency: 'EUR' } },
      previewToken: preview.data.previewToken,
      reason: 'solo lunedì'
    });
    expect(applied.status).toBe(200);
    expect(applied.data.priceRowsWritten).toBe(written.length);
  });
});
