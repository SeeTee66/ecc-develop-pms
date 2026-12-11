import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import { createHash, randomUUID } from 'node:crypto';
import { and, eq, gte, inArray, isNull, lte, or } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import * as schema from '../db/schema';
import { TENANT_DB, TenantDb } from '../db/tenant-db';
import type {
  CalendarApplyPayload,
  CalendarApplyResultDto,
  CalendarBatchPayload,
  CalendarBatchSummaryDto,
  CalendarPreviewDto,
  CalendarPriceNightDto,
  CalendarRestrictionOutcomeDto,
  DateRateDto,
  RestrictionChannel
} from '@resmart/contracts';
import {
  DomainError,
  addIsoDays,
  assertBatchPrice,
  assertBatchScope,
  expandDateRange,
  planPriceBatch,
  planRestrictionBatch,
  quoteStay,
  type CalendarRate,
  type PriceOperation,
  type RatePlan,
  type RestrictionFields,
  type RestrictionOperation
} from '@resmart/domain';
import { AuditService } from '../audit/audit.service';

type Db = NodePgDatabase<typeof schema>;

interface RoomInfo {
  id: string;
  name: string;
  baseRateMinor: number;
  currency: string;
}

interface Snapshot {
  rooms: RoomInfo[];
  /** Effective price per room and per night (calendar override > plan > base). */
  effective: Map<string, Map<string, number>>;
  overrides: schema.DateRateRow[];
  restrictions: schema.DateRestrictionRow[];
  currency: string;
}

function summarize(actions: readonly string[]): CalendarBatchSummaryDto {
  const summary: CalendarBatchSummaryDto = { create: 0, update: 0, remove: 0, unchanged: 0, skipped: 0 };
  for (const action of actions) {
    if (action === 'create') summary.create += 1;
    else if (action === 'update') summary.update += 1;
    else if (action === 'remove') summary.remove += 1;
    else if (action === 'unchanged') summary.unchanged += 1;
    else if (action === 'skipped') summary.skipped += 1;
  }
  return summary;
}

function snapshotFields(row: RestrictionFields) {
  return {
    stopSell: row.stopSell,
    minStay: row.minStay,
    maxStay: row.maxStay,
    closedToArrival: row.closedToArrival,
    closedToDeparture: row.closedToDeparture,
    minAdvanceDays: row.minAdvanceDays,
    maxAdvanceDays: row.maxAdvanceDays
  };
}

function toDomainPriceOperation(body: CalendarBatchPayload): PriceOperation | null {
  const price = body.price;
  if (!price) return null;
  if (price.kind === 'set') return { kind: 'set', amountMinor: price.amount.amount };
  if (price.kind === 'percent') return { kind: 'percent', deltaPct: price.deltaPct };
  return { kind: 'remove' };
}

function toDomainRestrictionOperation(body: CalendarBatchPayload): RestrictionOperation | null {
  const restriction = body.restrictions;
  if (!restriction) return null;
  if (restriction.kind === 'remove') return { kind: 'remove', channel: restriction.channel };
  const fields: Partial<Omit<RestrictionFields, 'channel'>> = {};
  // Only the fields the operator stated are merged: an unmentioned flag keeps
  // the value of the night instead of being silently reset.
  if (restriction.stopSell !== undefined) fields.stopSell = restriction.stopSell;
  if (restriction.minStay !== undefined) fields.minStay = restriction.minStay;
  if (restriction.maxStay !== undefined) fields.maxStay = restriction.maxStay;
  if (restriction.closedToArrival !== undefined) fields.closedToArrival = restriction.closedToArrival;
  if (restriction.closedToDeparture !== undefined) fields.closedToDeparture = restriction.closedToDeparture;
  if (restriction.minAdvanceDays !== undefined) fields.minAdvanceDays = restriction.minAdvanceDays;
  if (restriction.maxAdvanceDays !== undefined) fields.maxAdvanceDays = restriction.maxAdvanceDays;
  return { kind: 'set', channel: restriction.channel, fields };
}

/**
 * Calendar batch editing (FR-06-06): preview a price/restriction change over a
 * date range, compare it night by night, then apply exactly what was shown.
 *
 * Design notes:
 * - the calendar layer (`date_rates`) is explicit: it wins over plans and its
 *   removal restores plan pricing, so nothing is ever "silently re-priced";
 * - preview and apply run the same `buildPreview` code; the apply carries the
 *   preview token and is refused if the calendar moved in between
 *   (PREVIEW_STALE) — an accepted preview never writes a different result;
 * - a batch writes PMS data only: this call does not push ARI to distribution
 *   channels and the response says so instead of implying they were updated.
 */
@Injectable()
export class CalendarService {
  constructor(
    @Inject(TENANT_DB) private readonly tenantDb: TenantDb,
    private readonly audit: AuditService
  ) {}

  async list(tenantId: string, q: { from: string; to: string; roomId?: string | null }): Promise<DateRateDto[]> {
    if (q.to < q.from) throw new DomainError('to must not precede from', 'INVALID_DATE_RANGE');
    return this.tenantDb.withTenant(tenantId, async (db) => {
      const scope = q.roomId ? eq(schema.dateRates.roomId, q.roomId) : isNull(schema.dateRates.roomId);
      const rows = await db
        .select()
        .from(schema.dateRates)
        .where(and(gte(schema.dateRates.stayDate, q.from), lte(schema.dateRates.stayDate, q.to), scope))
        .orderBy(schema.dateRates.stayDate);
      return rows.map((row) => ({
        id: row.id,
        roomId: row.roomId,
        stayDate: row.stayDate,
        amount: { amount: row.amountMinor, currency: row.currency }
      }));
    });
  }

  async preview(tenantId: string, body: CalendarBatchPayload): Promise<CalendarPreviewDto> {
    return this.tenantDb.withTenant(tenantId, (db) => this.buildPreview(db, body));
  }

  async apply(tenantId: string, actorId: string | undefined, body: CalendarApplyPayload): Promise<CalendarApplyResultDto> {
    return this.tenantDb.withTenantTx(tenantId, async (db) => {
      const preview = await this.buildPreview(db, body);
      if (preview.previewToken !== body.previewToken) {
        throw new DomainError(
          'the calendar changed since this preview was generated: review the comparison again',
          'PREVIEW_STALE'
        );
      }

      const roomId = body.roomId ?? null;
      let priceRowsWritten = 0;
      let restrictionRowsWritten = 0;

      for (const night of preview.price?.nights ?? []) {
        if (night.action === 'unchanged' || night.action === 'skipped') continue;
        await this.writePriceRow(db, tenantId, actorId, {
          roomId,
          date: night.date,
          amountMinor: night.overrideAfter?.amount ?? null,
          currency: preview.currency
        });
        priceRowsWritten += 1;
      }

      for (const row of preview.restrictions?.rows ?? []) {
        if (row.action === 'unchanged' || row.action === 'skipped') continue;
        await this.writeRestrictionRow(db, tenantId, actorId, {
          roomId,
          date: row.date,
          channel: row.channel,
          after: row.after
        });
        restrictionRowsWritten += 1;
      }

      const auditId = randomUUID();
      await this.audit.log(db, tenantId, {
        entityType: 'calendar_batch',
        entityId: auditId,
        action: 'calendar_batch.applied',
        reason: body.reason,
        actorId
      });

      return {
        preview,
        appliedAt: new Date().toISOString(),
        auditEntityIds: [auditId],
        priceRowsWritten,
        restrictionRowsWritten
      };
    });
  }

  private async buildPreview(db: Db, body: CalendarBatchPayload): Promise<CalendarPreviewDto> {
    const roomId = body.roomId ?? null;
    const dates = expandDateRange(body.dateFrom, body.dateTo);
    const priceOperation = toDomainPriceOperation(body);
    const restrictionOperation = toDomainRestrictionOperation(body);
    if (!priceOperation && !restrictionOperation) {
      throw new DomainError('a batch needs a price or a restriction change', 'INVALID_BATCH');
    }

    const snapshot = await this.loadSnapshot(db, { roomId, from: body.dateFrom, to: body.dateTo });

    let price: CalendarPreviewDto['price'] = null;
    let currency = snapshot.currency;
    if (priceOperation) {
      assertBatchScope(priceOperation, roomId);
      assertBatchPrice(priceOperation);
      if (priceOperation.kind === 'set' && body.price?.kind === 'set') {
        const requested = body.price.amount.currency;
        if (requested !== snapshot.currency) {
          throw new DomainError(
            `batch price is in ${requested}, the affected rooms are in ${snapshot.currency} (single-currency launch)`,
            'CURRENCY_MISMATCH'
          );
        }
        currency = requested;
      }

      const scopeOverrides = snapshot.overrides.filter((row) => row.roomId === roomId);
      const nights = planPriceBatch({
        dates,
        operation: priceOperation,
        daysOfWeek: body.daysOfWeek ?? null,
        currentFor: (date) => scopeOverrides.find((row) => row.stayDate === date)?.amountMinor ?? null,
        baseFor: (date) => (roomId ? (snapshot.effective.get(roomId)?.get(date) ?? null) : null)
      });

      const roomsForScope = roomId ? snapshot.rooms.filter((r) => r.id === roomId) : snapshot.rooms;
      let totalDeltaMinor = 0;
      const dtoNights: CalendarPriceNightDto[] = nights.map((night) => {
        const amounts = roomsForScope
          .map((room) => snapshot.effective.get(room.id)?.get(night.date) ?? null)
          .filter((amount): amount is number => amount !== null);
        const distinct = new Set(amounts);
        const currentAmountMinor = distinct.size === 1 ? [...distinct][0]! : null;
        const deltaMinor =
          night.proposedMinor !== null && currentAmountMinor !== null ? night.proposedMinor - currentAmountMinor : null;
        if (deltaMinor !== null) totalDeltaMinor += deltaMinor;

        return {
          date: night.date,
          currentAmount: currentAmountMinor === null ? null : { amount: currentAmountMinor, currency },
          mixedPrices: distinct.size > 1,
          overrideBefore: night.currentMinor === null ? null : { amount: night.currentMinor, currency },
          overrideAfter: night.proposedMinor === null ? null : { amount: night.proposedMinor, currency },
          action: night.action,
          delta: deltaMinor === null ? null : { amount: deltaMinor, currency },
          reason: night.reason
        };
      });

      price = {
        operation: priceOperation.kind,
        nights: dtoNights,
        summary: summarize(nights.map((n) => n.action)),
        totalDelta: { amount: totalDeltaMinor, currency }
      };
    }

    let restrictions: CalendarPreviewDto['restrictions'] = null;
    if (restrictionOperation) {
      const scopeRows = snapshot.restrictions.filter((row) => row.roomId === roomId);
      const planned = planRestrictionBatch({
        dates,
        operation: restrictionOperation,
        roomId,
        daysOfWeek: body.daysOfWeek ?? null,
        currentFor: (date, channel) => {
          const row = scopeRows.find((r) => r.stayDate === date && r.channel === channel);
          if (!row) return null;
          return {
            roomId: row.roomId,
            channel: row.channel,
            stopSell: row.stopSell,
            minStay: row.minStay,
            maxStay: row.maxStay,
            closedToArrival: row.closedToArrival,
            closedToDeparture: row.closedToDeparture,
            minAdvanceDays: row.minAdvanceDays,
            maxAdvanceDays: row.maxAdvanceDays
          };
        }
      });

      const rows: CalendarRestrictionOutcomeDto[] = planned.map((row) => ({
        date: row.date,
        channel: row.channel,
        action: row.action,
        before: row.before ? snapshotFields(row.before) : null,
        after: row.after ? snapshotFields(row.after) : null,
        reason: row.reason
      }));

      restrictions = {
        operation: restrictionOperation.kind,
        rows,
        summary: summarize(planned.map((r) => r.action))
      };
    }

    const scopeLabel = roomId ? (snapshot.rooms.find((r) => r.id === roomId)?.name ?? roomId) : 'Tutta la struttura';
    const roomsAffected = price ? (roomId ? 1 : snapshot.rooms.length) : 1;
    const channels = this.channelsTouched(restrictionOperation);

    return {
      scope: { roomId, label: scopeLabel, roomsAffected },
      span: { from: body.dateFrom, to: body.dateTo, days: dates.length },
      currency,
      price,
      restrictions,
      channels: {
        applied: channels.applied,
        externalSynced: false,
        note: 'Il batch aggiorna solo le regole interne del PMS: nessun canale esterno viene dichiarato sincronizzato.'
      },
      previewToken: this.fingerprint(body, snapshot, dates),
      generatedAt: new Date().toISOString()
    };
  }

  /**
   * Which internal channels the rules apply to. `all` covers the direct and the
   * booking engine scopes; external OTA channels are never claimed as updated.
   */
  private channelsTouched(operation: RestrictionOperation | null): { applied: RestrictionChannel[] } {
    if (!operation) return { applied: ['direct', 'booking_engine'] };
    return { applied: operation.channel === 'all' ? ['direct', 'booking_engine'] : [operation.channel] };
  }

  /**
   * Deterministic digest of everything the preview depended on: request,
   * effective prices and the raw calendar/restriction rows. Recomputing it at
   * apply time is what makes "apply exactly what you saw" true.
   */
  private fingerprint(body: CalendarBatchPayload, snapshot: Snapshot, dates: readonly string[]): string {
    const price = body.price
      ? body.price.kind === 'set'
        ? { kind: 'set', amount: body.price.amount.amount, currency: body.price.amount.currency }
        : body.price.kind === 'percent'
          ? { kind: 'percent', deltaPct: body.price.deltaPct }
          : { kind: 'remove' }
      : null;
    const restriction = body.restrictions
      ? body.restrictions.kind === 'set'
        ? {
            kind: 'set',
            channel: body.restrictions.channel,
            stopSell: body.restrictions.stopSell ?? null,
            minStay: body.restrictions.minStay ?? null,
            maxStay: body.restrictions.maxStay ?? null,
            closedToArrival: body.restrictions.closedToArrival ?? null,
            closedToDeparture: body.restrictions.closedToDeparture ?? null,
            minAdvanceDays: body.restrictions.minAdvanceDays ?? null,
            maxAdvanceDays: body.restrictions.maxAdvanceDays ?? null
          }
        : { kind: 'remove', channel: body.restrictions.channel }
      : null;

    const state = {
      request: {
        roomId: body.roomId ?? null,
        from: body.dateFrom,
        to: body.dateTo,
        daysOfWeek: body.daysOfWeek ? [...body.daysOfWeek].sort() : null,
        price,
        restriction
      },
      currency: snapshot.currency,
      effective: snapshot.rooms
        .map((room) => [room.id, dates.map((d) => snapshot.effective.get(room.id)?.get(d) ?? null)])
        .sort(),
      overrides: snapshot.overrides.map((row) => [row.roomId, row.stayDate, row.amountMinor]).sort(),
      restrictions: snapshot.restrictions
        .map((row) => [
          row.roomId,
          row.stayDate,
          row.channel,
          row.stopSell,
          row.minStay,
          row.maxStay,
          row.closedToArrival,
          row.closedToDeparture,
          row.minAdvanceDays,
          row.maxAdvanceDays
        ])
        .sort()
    };

    return createHash('sha256').update(JSON.stringify(state)).digest('hex');
  }

  private async loadSnapshot(db: Db, opts: { roomId: string | null; from: string; to: string }): Promise<Snapshot> {
    const roomColumns = {
      id: schema.rooms.id,
      name: schema.rooms.name,
      baseRateMinor: schema.rooms.baseRateMinor,
      currency: schema.rooms.baseRateCurrency
    };
    const roomRows = opts.roomId
      ? await db.select(roomColumns).from(schema.rooms).where(eq(schema.rooms.id, opts.roomId))
      : await db.select(roomColumns).from(schema.rooms).orderBy(schema.rooms.name);

    if (opts.roomId && roomRows.length === 0) {
      throw new NotFoundException({ code: 'NOT_FOUND', message: `room ${opts.roomId} not found` });
    }

    const rooms: RoomInfo[] = roomRows.map((row) => ({
      id: row.id,
      name: row.name,
      baseRateMinor: row.baseRateMinor,
      currency: row.currency
    }));

    const currencies = new Set(rooms.map((r) => r.currency));
    if (currencies.size > 1) {
      throw new DomainError(
        'rooms use different currencies: a batch needs a single currency scope (single-currency launch)',
        'CURRENCY_MISMATCH'
      );
    }
    const currency = [...currencies][0] ?? 'EUR';

    const roomIds = rooms.map((r) => r.id);
    const roomScope = roomIds.length > 0 ? inArray(schema.ratePlans.roomId, roomIds) : undefined;

    const planRows = await db
      .select()
      .from(schema.ratePlans)
      .where(
        and(
          isNull(schema.ratePlans.deactivatedAt),
          lte(schema.ratePlans.validFrom, opts.to),
          gte(schema.ratePlans.validTo, opts.from),
          roomScope ? or(isNull(schema.ratePlans.roomId), roomScope) : isNull(schema.ratePlans.roomId)
        )
      );

    const plans: RatePlan[] = planRows.map((row) => {
      if (row.currency !== currency) {
        throw new DomainError(
          `rate plan ${row.name} is in ${row.currency}, the affected rooms are in ${currency}`,
          'CURRENCY_MISMATCH'
        );
      }
      return {
        id: row.id,
        roomId: row.roomId,
        amountMinor: row.amountMinor,
        priority: row.priority,
        daysOfWeek: row.daysOfWeek ? row.daysOfWeek.map((d) => Number(d)) : null,
        validFrom: row.validFrom,
        validTo: row.validTo,
        minRateMinor: row.minRateMinor,
        maxRateMinor: row.maxRateMinor
      };
    });

    const overrideRoomScope = roomIds.length > 0 ? inArray(schema.dateRates.roomId, roomIds) : undefined;
    const overrides = await db
      .select()
      .from(schema.dateRates)
      .where(
        and(
          gte(schema.dateRates.stayDate, opts.from),
          lte(schema.dateRates.stayDate, opts.to),
          overrideRoomScope ? or(isNull(schema.dateRates.roomId), overrideRoomScope) : isNull(schema.dateRates.roomId)
        )
      );

    const calendarRates: CalendarRate[] = overrides.map((row) => ({
      id: row.id,
      roomId: row.roomId,
      stayDate: row.stayDate,
      amountMinor: row.amountMinor
    }));

    const effective = new Map<string, Map<string, number>>();
    for (const room of rooms) {
      const quote = quoteStay(plans, {
        roomId: room.id,
        checkIn: opts.from,
        checkOut: addIsoDays(opts.to, 1),
        baseRateMinor: room.baseRateMinor,
        calendarRates
      });
      effective.set(room.id, new Map(quote.nights.map((night) => [night.date, night.amountMinor])));
    }

    const restrictionRoomScope = roomIds.length > 0 ? inArray(schema.dateRestrictions.roomId, roomIds) : undefined;
    const restrictions = await db
      .select()
      .from(schema.dateRestrictions)
      .where(
        and(
          gte(schema.dateRestrictions.stayDate, opts.from),
          lte(schema.dateRestrictions.stayDate, opts.to),
          restrictionRoomScope
            ? or(isNull(schema.dateRestrictions.roomId), restrictionRoomScope)
            : isNull(schema.dateRestrictions.roomId)
        )
      );

    return { rooms, effective, overrides, restrictions, currency };
  }

  private async writePriceRow(
    db: Db,
    tenantId: string,
    actorId: string | undefined,
    input: { roomId: string | null; date: string; amountMinor: number | null; currency: string }
  ): Promise<void> {
    const scope = input.roomId ? eq(schema.dateRates.roomId, input.roomId) : isNull(schema.dateRates.roomId);
    const [existing] = await db
      .select()
      .from(schema.dateRates)
      .where(and(eq(schema.dateRates.stayDate, input.date), scope))
      .for('update');

    if (input.amountMinor === null) {
      if (existing) await db.delete(schema.dateRates).where(eq(schema.dateRates.id, existing.id));
      return;
    }

    if (existing) {
      await db
        .update(schema.dateRates)
        .set({ amountMinor: input.amountMinor, updatedAt: new Date() })
        .where(eq(schema.dateRates.id, existing.id));
      return;
    }

    await db.insert(schema.dateRates).values({
      tenantId,
      roomId: input.roomId,
      stayDate: input.date,
      amountMinor: input.amountMinor,
      currency: input.currency,
      createdBy: actorId ?? null
    });
  }

  private async writeRestrictionRow(
    db: Db,
    tenantId: string,
    actorId: string | undefined,
    input: {
      roomId: string | null;
      date: string;
      channel: RestrictionChannel;
      after: ReturnType<typeof snapshotFields> | null;
    }
  ): Promise<void> {
    const scope = input.roomId
      ? eq(schema.dateRestrictions.roomId, input.roomId)
      : isNull(schema.dateRestrictions.roomId);
    const where = and(
      eq(schema.dateRestrictions.stayDate, input.date),
      eq(schema.dateRestrictions.channel, input.channel),
      scope
    );
    const [existing] = await db.select().from(schema.dateRestrictions).where(where).for('update');

    if (input.after === null) {
      if (existing) await db.delete(schema.dateRestrictions).where(eq(schema.dateRestrictions.id, existing.id));
      return;
    }

    const values = { roomId: input.roomId, channel: input.channel, ...input.after };

    if (existing) {
      await db
        .update(schema.dateRestrictions)
        .set({ ...values, updatedAt: new Date() })
        .where(eq(schema.dateRestrictions.id, existing.id));
      return;
    }

    await db.insert(schema.dateRestrictions).values({
      tenantId,
      stayDate: input.date,
      createdBy: actorId ?? null,
      ...values
    });
  }
}
