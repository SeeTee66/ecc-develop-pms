import { randomBytes, createHash } from 'node:crypto';
import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import { and, eq, inArray, isNull } from 'drizzle-orm';
import * as schema from '../db/schema';
import { TENANT_DB, TenantDb } from '../db/tenant-db';
import { DomainError, buildIcs, parseIcs } from '@resmart/domain';
import type { CreateIcalExportResponse, IcalFeedDto, IcalSyncResultDto } from '@resmart/contracts';
import { AuditService } from '../audit/audit.service';
import { assertSafeWebhookTarget } from '../integrations/webhook-target';

const MAX_FEED_BYTES = 2 * 1024 * 1024;
const FETCH_TIMEOUT_MS = 10_000;
const HOLDING_STATES = ['provisional', 'confirmed'] as const;

function sha256(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

function toFeedDto(row: schema.IcalFeedRow, roomName: string | null): IcalFeedDto {
  return {
    id: row.id,
    roomId: row.roomId,
    roomName,
    kind: row.kind as 'import' | 'export',
    label: row.label,
    url: row.url,
    lastSyncedAt: row.lastSyncedAt ? row.lastSyncedAt.toISOString() : null,
    lastStatus: (row.lastStatus as 'ok' | 'error' | null) ?? null,
    lastError: row.lastError,
    createdAt: row.createdAt.toISOString()
  };
}

/**
 * iCal bridge (T2.2b): the cheap, contract-free half of a channel manager.
 *
 * Outbound: every room gets a public .ics listing the nights we cannot sell
 * (reservations + blocks). Inbound: an OTA/portal .ics is pulled and materialised
 * as room_date_blocks, keyed by event UID so a re-sync updates moved events and
 * releases cancelled ones instead of duplicating them.
 *
 * What it does NOT do, by design: prices. iCal carries availability only, so rates
 * still travel through the channel manager or the direct booking engine.
 */
@Injectable()
export class IcalService {
  constructor(
    @Inject(TENANT_DB) private readonly tenantDb: TenantDb,
    private readonly audit: AuditService
  ) {}

  async list(tenantId: string): Promise<IcalFeedDto[]> {
    return this.tenantDb.withTenant(tenantId, async (db) => {
      const rows = await db.select().from(schema.icalFeeds).orderBy(schema.icalFeeds.createdAt);
      const rooms = await db.select({ id: schema.rooms.id, name: schema.rooms.name }).from(schema.rooms);
      const names = new Map(rooms.map((room) => [room.id, room.name]));
      return rows.map((row) => toFeedDto(row, row.roomId ? names.get(row.roomId) ?? null : null));
    });
  }

  async createExport(tenantId: string, actorId: string | undefined, body: { roomId: string; label: string }): Promise<CreateIcalExportResponse> {
    const token = randomBytes(24).toString('hex');
    return this.tenantDb.withTenantTx(tenantId, async (db) => {
      const [room] = await db.select().from(schema.rooms).where(eq(schema.rooms.id, body.roomId));
      if (!room) throw new NotFoundException({ code: 'NOT_FOUND', message: 'unknown room' });
      const [feed] = await db
        .insert(schema.icalFeeds)
        .values({ tenantId, roomId: body.roomId, kind: 'export', label: body.label, tokenHash: sha256(token), createdBy: actorId ?? null })
        .returning();
      await this.audit.log(db, tenantId, {
        entityType: 'ical_feed',
        entityId: feed!.id,
        action: 'ical.export_created',
        reason: body.label,
        actorId
      });
      return {
        id: feed!.id,
        path: `/public/ical/${token}.ics`,
        url: `/public/ical/${token}.ics`,
        roomName: room.name
      };
    });
  }

  async createImport(tenantId: string, actorId: string | undefined, body: { roomId: string; url: string; label: string }): Promise<IcalFeedDto> {
    try {
      await assertSafeWebhookTarget(body.url);
    } catch {
      throw new DomainError('the iCal URL resolves to a private or loopback address', 'ICAL_TARGET_BLOCKED');
    }
    return this.tenantDb.withTenantTx(tenantId, async (db) => {
      const [room] = await db.select().from(schema.rooms).where(eq(schema.rooms.id, body.roomId));
      if (!room) throw new NotFoundException({ code: 'NOT_FOUND', message: 'unknown room' });
      const [feed] = await db
        .insert(schema.icalFeeds)
        .values({ tenantId, roomId: body.roomId, kind: 'import', label: body.label, url: body.url, createdBy: actorId ?? null })
        .returning();
      await this.audit.log(db, tenantId, {
        entityType: 'ical_feed',
        entityId: feed!.id,
        action: 'ical.import_created',
        reason: body.url,
        actorId
      });
      return toFeedDto(feed!, room.name);
    });
  }

  async remove(tenantId: string, actorId: string | undefined, feedId: string): Promise<{ removed: true }> {
    return this.tenantDb.withTenantTx(tenantId, async (db) => {
      const [feed] = await db.select().from(schema.icalFeeds).where(eq(schema.icalFeeds.id, feedId));
      if (!feed) throw new NotFoundException({ code: 'NOT_FOUND', message: 'unknown feed' });
      // Imported blocks stop being refreshed; release them so deleting a feed does
      // not silently keep inventory blocked forever.
      const events = await db.select().from(schema.icalEvents).where(eq(schema.icalEvents.feedId, feedId));
      for (const event of events) {
        if (!event.blockId) continue;
        await db
          .update(schema.roomDateBlocks)
          .set({ releasedAt: new Date(), releaseReason: 'iCal feed removed' })
          .where(and(eq(schema.roomDateBlocks.id, event.blockId), isNull(schema.roomDateBlocks.releasedAt)));
      }
      await db.delete(schema.icalFeeds).where(eq(schema.icalFeeds.id, feedId));
      await this.audit.log(db, tenantId, {
        entityType: 'ical_feed',
        entityId: feedId,
        action: 'ical.feed_removed',
        reason: feed.label,
        actorId
      });
      return { removed: true as const };
    });
  }

  async sync(tenantId: string, actorId: string | undefined, feedId: string): Promise<IcalSyncResultDto> {
    const feed = await this.tenantDb.withTenant(tenantId, async (db) => {
      const [row] = await db.select().from(schema.icalFeeds).where(eq(schema.icalFeeds.id, feedId));
      return row;
    });
    if (!feed) throw new NotFoundException({ code: 'NOT_FOUND', message: 'unknown feed' });
    if (feed.kind !== 'import' || !feed.url || !feed.roomId) {
      throw new DomainError('only import feeds with a room can be synced', 'ICAL_FEED_NOT_IMPORT');
    }

    let parsed;
    try {
      parsed = parseIcs(await this.download(feed.url));
    } catch (error) {
      const message = error instanceof Error ? error.message : 'download failed';
      await this.recordSync(tenantId, feedId, 'error', message);
      return { feedId, status: 'error', created: 0, updated: 0, removed: 0, skipped: 0, error: message };
    }

    return this.tenantDb.withTenantTx(tenantId, async (db) => {
      const existing = await db.select().from(schema.icalEvents).where(eq(schema.icalEvents.feedId, feedId));
      const byUid = new Map(existing.map((row) => [row.uid, row]));
      const seen = new Set<string>();
      let created = 0;
      let updated = 0;

      for (const event of parsed.events) {
        seen.add(event.uid);
        const known = byUid.get(event.uid);
        if (known) {
          if (known.dateFrom === event.dateFrom && known.dateTo === event.dateTo) continue;
          if (known.blockId) {
            await db
              .update(schema.roomDateBlocks)
              .set({ dateFrom: event.dateFrom, dateTo: event.dateTo })
              .where(and(eq(schema.roomDateBlocks.id, known.blockId), isNull(schema.roomDateBlocks.releasedAt)));
          }
          await db.update(schema.icalEvents).set({ dateFrom: event.dateFrom, dateTo: event.dateTo, summary: event.summary }).where(eq(schema.icalEvents.id, known.id));
          updated += 1;
          continue;
        }

        const [block] = await db
          .insert(schema.roomDateBlocks)
          .values({
            tenantId,
            roomId: feed.roomId!,
            dateFrom: event.dateFrom,
            dateTo: event.dateTo,
            reason: `iCal: ${feed.label}`.slice(0, 200),
            createdBy: null
          })
          .returning();
        await db.insert(schema.icalEvents).values({
          tenantId,
          feedId,
          uid: event.uid,
          dateFrom: event.dateFrom,
          dateTo: event.dateTo,
          summary: event.summary,
          blockId: block!.id
        });
        created += 1;
      }

      // Events that disappeared from the feed are cancelled upstream: release them.
      let removed = 0;
      for (const row of existing) {
        if (seen.has(row.uid)) continue;
        if (row.blockId) {
          await db
            .update(schema.roomDateBlocks)
            .set({ releasedAt: new Date(), releaseReason: 'iCal event removed upstream' })
            .where(and(eq(schema.roomDateBlocks.id, row.blockId), isNull(schema.roomDateBlocks.releasedAt)));
        }
        await db.delete(schema.icalEvents).where(eq(schema.icalEvents.id, row.id));
        removed += 1;
      }

      await db
        .update(schema.icalFeeds)
        .set({ lastSyncedAt: new Date(), lastStatus: 'ok', lastError: null })
        .where(eq(schema.icalFeeds.id, feedId));
      await this.audit.log(db, tenantId, {
        entityType: 'ical_feed',
        entityId: feedId,
        action: 'ical.synced',
        reason: `created ${created}, updated ${updated}, removed ${removed}`,
        actorId
      });
      return { feedId, status: 'ok' as const, created, updated, removed, skipped: parsed.skipped, error: null };
    });
  }

  /** Public feed: the token is the only credential, so it is treated as a secret. */
  async publicCalendar(token: string): Promise<{ body: string; calendarName: string } | null> {
    const rows = await this.tenantDb.withAdmin(async (db) =>
      db.select().from(schema.icalFeeds).where(and(eq(schema.icalFeeds.tokenHash, sha256(token)), eq(schema.icalFeeds.kind, 'export'))).limit(1)
    );
    const feed = rows[0];
    if (!feed || !feed.roomId) return null;

    return this.tenantDb.withTenant(feed.tenantId, async (db) => {
      const [room] = await db.select().from(schema.rooms).where(eq(schema.rooms.id, feed.roomId!));
      const reservations = await db
        .select({ id: schema.reservations.id, checkIn: schema.reservations.checkIn, checkOut: schema.reservations.checkOut })
        .from(schema.reservations)
        .where(and(eq(schema.reservations.roomId, feed.roomId!), inArray(schema.reservations.state, [...HOLDING_STATES])));
      const blocks = await db
        .select({ id: schema.roomDateBlocks.id, dateFrom: schema.roomDateBlocks.dateFrom, dateTo: schema.roomDateBlocks.dateTo, reason: schema.roomDateBlocks.reason })
        .from(schema.roomDateBlocks)
        .where(and(eq(schema.roomDateBlocks.roomId, feed.roomId!), isNull(schema.roomDateBlocks.releasedAt)));

      const events = [
        ...reservations.map((reservation) => ({
          uid: `reservation-${reservation.id}@resmart`,
          dateFrom: reservation.checkIn,
          dateTo: reservation.checkOut,
          summary: 'Non disponibile'
        })),
        ...blocks.map((block) => ({
          uid: `block-${block.id}@resmart`,
          dateFrom: block.dateFrom,
          dateTo: block.dateTo,
          summary: block.reason.slice(0, 120)
        }))
      ];
      return { body: buildIcs({ calendarName: room?.name ?? 'RESMART', events }), calendarName: room?.name ?? 'RESMART' };
    });
  }

  private async download(url: string): Promise<string> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
    try {
      const res = await fetch(url, { signal: controller.signal, headers: { accept: 'text/calendar, text/plain;q=0.9, */*;q=0.5' } });
      if (!res.ok) throw new Error(`feed responded ${res.status}`);
      const text = await res.text();
      if (text.length > MAX_FEED_BYTES) throw new Error('feed is larger than 2 MB');
      if (!text.includes('BEGIN:VCALENDAR')) throw new Error('response is not an iCalendar document');
      return text;
    } finally {
      clearTimeout(timer);
    }
  }

  private async recordSync(tenantId: string, feedId: string, status: 'ok' | 'error', error: string | null): Promise<void> {
    await this.tenantDb.withTenantTx(tenantId, async (db) => {
      await db.update(schema.icalFeeds).set({ lastSyncedAt: new Date(), lastStatus: status, lastError: error }).where(eq(schema.icalFeeds.id, feedId));
    });
  }
}
