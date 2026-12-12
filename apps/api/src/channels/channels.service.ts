import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import { and, eq, gt, inArray, isNull, sql } from 'drizzle-orm';
import * as schema from '../db/schema';
import { TENANT_DB, TenantDb } from '../db/tenant-db';
import { DomainError, addIsoDays, isSellable } from '@resmart/domain';
import type { ChannelPushDto, ChannelPushRequest, ChannelPushResultDto } from '@resmart/contracts';
import { loadRoomQuote } from '../pricing/quote';
import { AuditService } from '../audit/audit.service';
import { CHANNEL_MANAGER, type AriEntry, type ChannelManager } from './channel-manager';
import { ConnectorsService } from '../connectors/connectors.service';

const MAX_DAYS = 62;
const INVENTORY_STATES = ['provisional', 'confirmed'] as const;

function toDto(row: schema.ChannelPushRow): ChannelPushDto {
  return {
    id: row.id,
    roomId: row.roomId,
    provider: row.provider,
    date: row.stayDate,
    available: row.available,
    rate: row.rateMinor !== null && row.currency ? { amount: row.rateMinor, currency: row.currency } : null,
    status: row.status,
    error: row.error,
    pushedAt: row.pushedAt.toISOString()
  };
}

/**
 * Outbound ARI (T2.2, DEC-03b): push availability + price per room per night to
 * the channel manager. What we send is what the PMS believes is sellable —
 * reservations, blocks and live holds all remove inventory before the push.
 */
@Injectable()
export class ChannelsService {
  constructor(
    @Inject(TENANT_DB) private readonly tenantDb: TenantDb,
    @Inject(CHANNEL_MANAGER) private readonly channel: ChannelManager,
    private readonly audit: AuditService,
    private readonly connectors: ConnectorsService
  ) {}

  async push(tenantId: string, actorId: string | undefined, body: ChannelPushRequest): Promise<ChannelPushResultDto> {
    if (!(await this.connectors.isEnabled(tenantId, 'siteminder_ari'))) {
      throw new DomainError('the SiteMinder connector is paused for this property', 'CONNECTOR_PAUSED');
    }
    const days: string[] = [];
    for (let d = body.from; d < body.to; d = addIsoDays(d, 1)) {
      days.push(d);
      if (days.length > MAX_DAYS) throw new DomainError(`ARI window is limited to ${MAX_DAYS} days`, 'CHANNEL_WINDOW_TOO_LONG');
    }

    return this.tenantDb.withTenantTx(tenantId, async (db) => {
      const rooms = await db.select().from(schema.rooms).orderBy(schema.rooms.name);
      if (rooms.length === 0) throw new NotFoundException({ code: 'NOT_FOUND', message: 'no rooms to distribute' });

      const reservations = await db
        .select({ roomId: schema.reservations.roomId, checkIn: schema.reservations.checkIn, checkOut: schema.reservations.checkOut })
        .from(schema.reservations)
        .where(
          and(
            inArray(schema.reservations.state, [...INVENTORY_STATES]),
            sql`${schema.reservations.checkIn} < ${body.to}`,
            sql`${schema.reservations.checkOut} > ${body.from}`
          )
        );

      const blocks = await db
        .select({ roomId: schema.roomDateBlocks.roomId, dateFrom: schema.roomDateBlocks.dateFrom, dateTo: schema.roomDateBlocks.dateTo })
        .from(schema.roomDateBlocks)
        .where(
          and(
            isNull(schema.roomDateBlocks.releasedAt),
            sql`${schema.roomDateBlocks.dateFrom} < ${body.to}`,
            sql`${schema.roomDateBlocks.dateTo} > ${body.from}`
          )
        );

      const holds = await db
        .select({ roomId: schema.bookingHolds.roomId, checkIn: schema.bookingHolds.checkIn, checkOut: schema.bookingHolds.checkOut })
        .from(schema.bookingHolds)
        .where(
          and(
            eq(schema.bookingHolds.state, 'active'),
            gt(schema.bookingHolds.expiresAt, new Date()),
            sql`${schema.bookingHolds.checkIn} < ${body.to}`,
            sql`${schema.bookingHolds.checkOut} > ${body.from}`
          )
        );

      const entries: AriEntry[] = [];
      for (const room of rooms) {
        let rates: Map<string, number> | null = null;
        let currency: string | null = null;
        try {
          const quote = await loadRoomQuote(db, room.id, body.from, body.to);
          rates = new Map(quote.nights.map((n) => [n.date, n.amountMinor]));
          currency = quote.currency;
        } catch (error) {
          if (!(error instanceof DomainError)) throw error;
          rates = null; // pricing conflict: distribute "closed" rather than a guessed price
        }

        for (const day of days) {
          const booked = reservations.some((r) => r.roomId === room.id && r.checkIn <= day && r.checkOut > day);
          const blocked = blocks.some((b) => b.roomId === room.id && b.dateFrom <= day && b.dateTo > day);
          const held = holds.some((h) => h.roomId === room.id && h.checkIn <= day && h.checkOut > day);
          const available = isSellable(room.technicalState) && !booked && !blocked && !held;
          const rateMinor = available ? rates?.get(day) ?? null : null;

          entries.push({ roomId: room.id, date: day, available, rateMinor, currency: available ? currency : null });
        }
      }

      const results = await this.channel.push(entries);
      const byKey = new Map(results.map((r) => [`${r.roomId}:${r.date}`, r]));

      const rows = entries.map((entry) => {
        const result = byKey.get(`${entry.roomId}:${entry.date}`);
        return {
          tenantId,
          roomId: entry.roomId,
          provider: this.channel.name,
          stayDate: entry.date,
          available: entry.available,
          rateMinor: entry.rateMinor,
          currency: entry.currency,
          status: (result?.status ?? 'rejected') as 'accepted' | 'rejected',
          providerRef: result?.providerRef ?? null,
          error: result?.error ?? (result ? null : 'NO_RESULT')
        };
      });

      await db.insert(schema.channelPushes).values(rows);

      const accepted = rows.filter((r) => r.status === 'accepted').length;
      await this.audit.log(db, tenantId, {
        entityType: 'room',
        entityId: rooms[0]!.id,
        action: 'channel.pushed',
        reason: `${rows.length} ARI entries to ${this.channel.name} (${accepted} accepted)`,
        actorId
      });

      return {
        from: body.from,
        to: body.to,
        pushed: rows.length,
        accepted,
        rejected: rows.length - accepted,
        provider: this.channel.name
      };
    });
  }

  async list(tenantId: string, from: string, to: string): Promise<ChannelPushDto[]> {
    return this.tenantDb.withTenant(tenantId, async (db) => {
      const rows = await db
        .select()
        .from(schema.channelPushes)
        .where(and(sql`${schema.channelPushes.stayDate} >= ${from}`, sql`${schema.channelPushes.stayDate} < ${to}`))
        .orderBy(schema.channelPushes.stayDate, schema.channelPushes.roomId);
      return rows.map(toDto);
    });
  }
}
