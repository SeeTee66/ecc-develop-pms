import { randomBytes, createHash } from 'node:crypto';
import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import { and, eq, gt, inArray, isNull, lt } from 'drizzle-orm';
import * as schema from '../db/schema';
import { TENANT_DB, TenantDb } from '../db/tenant-db';
import { DomainError, isSellable, addIsoDays } from '@resmart/domain';
import type { CreateGoogleFeedResponse, GoogleFeedDto, GooglePricesRequest } from '@resmart/contracts';
import { AuditService } from '../audit/audit.service';
import { loadRoomQuote } from '../pricing/quote';

const HOLDING_STATES = ['provisional', 'confirmed'] as const;

function sha256(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

function esc(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;');
}

/** Google prices are decimals in the hotel currency; our storage is minor units. */
function major(minor: number): string {
  return (minor / 100).toFixed(2);
}

/**
 * Google Hotel Prices pull feed (T2.2d).
 *
 * Two documents, both token-addressed and read-only:
 *  - `metadata.xml`: one `<RoomData>` per room (name, capacity), sent to Google
 *    infrequently;
 *  - `prices.xml`: `<Result>` per room for the requested itinerary, with
 *    `<Unavailable><NoVacancy/>` when the room cannot be sold — the same rule the
 *    front desk and the booking engine use (reservations + blocks + technical
 *    state), so Google never sees a room we would refuse at reception.
 *
 * The feed is only useful once the hotel has a Hotel Center property and has
 * submitted a matching Hotel List Feed; the API cannot create that mapping.
 */
@Injectable()
export class GoogleFeedService {
  constructor(
    @Inject(TENANT_DB) private readonly tenantDb: TenantDb,
    private readonly audit: AuditService
  ) {}

  async list(tenantId: string): Promise<GoogleFeedDto[]> {
    return this.tenantDb.withTenant(tenantId, async (db) => {
      const rows = await db.select().from(schema.googleFeeds).orderBy(schema.googleFeeds.createdAt);
      return rows.map((row) => ({
        id: row.id,
        propertyId: row.propertyId,
        label: row.label,
        lastFetchedAt: row.lastFetchedAt ? row.lastFetchedAt.toISOString() : null,
        createdAt: row.createdAt.toISOString()
      }));
    });
  }

  async create(tenantId: string, actorId: string | undefined, body: { propertyId: string; label: string }): Promise<CreateGoogleFeedResponse> {
    const token = randomBytes(24).toString('hex');
    return this.tenantDb.withTenantTx(tenantId, async (db) => {
      const existing = await db.select().from(schema.googleFeeds).where(eq(schema.googleFeeds.propertyId, body.propertyId)).limit(1);
      if (existing[0]) throw new DomainError('a feed already exists for this Google property', 'GOOGLE_FEED_EXISTS');
      const [feed] = await db
        .insert(schema.googleFeeds)
        .values({ tenantId, propertyId: body.propertyId, label: body.label, tokenHash: sha256(token), createdBy: actorId ?? null })
        .returning();
      await this.audit.log(db, tenantId, {
        entityType: 'integration',
        entityId: feed!.id,
        action: 'google_feed.created',
        reason: body.propertyId,
        actorId
      });
      return {
        id: feed!.id,
        pricesPath: `/public/google/${token}/prices.xml?checkin={checkin}&nights={nights}`,
        metadataPath: `/public/google/${token}/metadata.xml`
      };
    });
  }

  async remove(tenantId: string, actorId: string | undefined, feedId: string): Promise<{ removed: true }> {
    return this.tenantDb.withTenantTx(tenantId, async (db) => {
      const [feed] = await db.select().from(schema.googleFeeds).where(eq(schema.googleFeeds.id, feedId));
      if (!feed) throw new NotFoundException({ code: 'NOT_FOUND', message: 'unknown feed' });
      await db.delete(schema.googleFeeds).where(eq(schema.googleFeeds.id, feedId));
      await this.audit.log(db, tenantId, {
        entityType: 'integration',
        entityId: feedId,
        action: 'google_feed.removed',
        reason: feed.propertyId,
        actorId
      });
      return { removed: true as const };
    });
  }

  async prices(token: string, query: GooglePricesRequest): Promise<string | null> {
    const feed = await this.resolve(token);
    if (!feed) return null;
    const checkOut = addIsoDays(query.checkin, query.nights);

    const body = await this.tenantDb.withTenantTx(feed.tenantId, async (db) => {
      const rooms = await db.select().from(schema.rooms).orderBy(schema.rooms.name);
      const reservations = await db
        .select({ roomId: schema.reservations.roomId })
        .from(schema.reservations)
        .where(
          and(
            inArray(schema.reservations.state, [...HOLDING_STATES]),
            lt(schema.reservations.checkIn, checkOut),
            gt(schema.reservations.checkOut, query.checkin)
          )
        );
      const bookedIds = new Set(reservations.map((row) => row.roomId));
      const blocks = await db
        .select({ roomId: schema.roomDateBlocks.roomId })
        .from(schema.roomDateBlocks)
        .where(
          and(
            isNull(schema.roomDateBlocks.releasedAt),
            lt(schema.roomDateBlocks.dateFrom, checkOut),
            gt(schema.roomDateBlocks.dateTo, query.checkin)
          )
        );
      const blockedIds = new Set(blocks.map((row) => row.roomId));

      const results: string[] = [];
      for (const room of rooms) {
        const sellable = isSellable(room.technicalState) && !bookedIds.has(room.id) && !blockedIds.has(room.id);
        if (!sellable) {
          results.push(
            `  <Result>\n    <Property>${esc(feed.propertyId)}</Property>\n    <RoomID>${esc(room.id)}</RoomID>\n    <PackageID>standard</PackageID>\n    <Checkin>${query.checkin}</Checkin>\n    <Nights>${query.nights}</Nights>\n    <Unavailable>\n      <NoVacancy/>\n    </Unavailable>\n  </Result>`
          );
          continue;
        }
        try {
          const quote = await loadRoomQuote(db, room.id, query.checkin, checkOut);
          results.push(
            `  <Result>\n    <Property>${esc(feed.propertyId)}</Property>\n    <RoomID>${esc(room.id)}</RoomID>\n    <PackageID>standard</PackageID>\n    <Checkin>${query.checkin}</Checkin>\n    <Nights>${query.nights}</Nights>\n    <Baserate currency="${esc(quote.currency)}">${major(quote.totalMinor)}</Baserate>\n    <Tax currency="${esc(quote.currency)}">0.00</Tax>\n    <OtherFees currency="${esc(quote.currency)}">0.00</OtherFees>\n  </Result>`
          );
        } catch {
          results.push(
            `  <Result>\n    <Property>${esc(feed.propertyId)}</Property>\n    <RoomID>${esc(room.id)}</RoomID>\n    <PackageID>standard</PackageID>\n    <Checkin>${query.checkin}</Checkin>\n    <Nights>${query.nights}</Nights>\n    <Unavailable>\n      <NoVacancy/>\n    </Unavailable>\n  </Result>`
          );
        }
      }
      return results.join('\n');
    });

    await this.tenantDb.withTenantTx(feed.tenantId, async (db) => {
      await db.update(schema.googleFeeds).set({ lastFetchedAt: new Date() }).where(eq(schema.googleFeeds.id, feed.id));
    });

    const stamp = new Date().toISOString();
    return `<?xml version="1.0" encoding="UTF-8"?>\n<Transaction timestamp="${stamp}" id="${feed.id}">\n${body}\n</Transaction>\n`;
  }

  async metadata(token: string): Promise<string | null> {
    const feed = await this.resolve(token);
    if (!feed) return null;
    const rooms = await this.tenantDb.withTenant(feed.tenantId, async (db) => db.select().from(schema.rooms).orderBy(schema.rooms.name));
    const blocks = rooms
      .map(
        (room) =>
          `    <RoomData>\n      <RoomID>${esc(room.id)}</RoomID>\n      <Name><Text text="${esc(room.name)}" language="it"/></Name>\n      <Description><Text text="${esc(`Camera ${room.name}`)}" language="it"/></Description>\n    </RoomData>`
      )
      .join('\n');
    const stamp = new Date().toISOString();
    return `<?xml version="1.0" encoding="UTF-8"?>\n<Transaction timestamp="${stamp}" id="${feed.id}">\n  <PropertyDataSet>\n    <Property>${esc(feed.propertyId)}</Property>\n${blocks}\n  </PropertyDataSet>\n</Transaction>\n`;
  }

  private async resolve(token: string): Promise<schema.GoogleFeedRow | null> {
    if (!/^[a-f0-9]{48}$/.test(token)) return null;
    const rows = await this.tenantDb.withAdmin(async (db) =>
      db.select().from(schema.googleFeeds).where(eq(schema.googleFeeds.tokenHash, sha256(token))).limit(1)
    );
    return rows[0] ?? null;
  }
}
