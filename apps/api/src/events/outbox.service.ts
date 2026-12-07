import { Injectable } from '@nestjs/common';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { eq, sql } from 'drizzle-orm';
import * as schema from '../db/schema';

type Db = NodePgDatabase<typeof schema>;

export interface OutboxEvent {
  eventType: string; // e.g. 'reservation.confirmed'
  aggregateId: string;
  payload?: Record<string, unknown>; // minimal — no PII (spec §3.3)
  correlationId?: string | null; // links related events (e.g. stay + reservation)
}

/**
 * Transactional outbox (spec §3.3): events are written in the SAME transaction as
 * the change they describe, so no state change is ever lost and no event is ever
 * published without its data. A publisher drains unpublished rows later (T2).
 *
 * `version` is a per-aggregate monotonic counter; the (aggregate_id, version)
 * unique constraint makes redelivery idempotent — consumers dedupe on it.
 */
@Injectable()
export class OutboxService {
  /** Append an event within the caller's open transaction (same client, same GUC). */
  async publish(db: Db, tenantId: string, event: OutboxEvent): Promise<void> {
    const [row] = await db
      .select({ next: sql<number>`coalesce(max(${schema.outbox.version}), 0) + 1` })
      .from(schema.outbox)
      .where(eq(schema.outbox.aggregateId, event.aggregateId));

    await db.insert(schema.outbox).values({
      tenantId,
      eventType: event.eventType,
      aggregateId: event.aggregateId,
      version: row?.next ?? 1,
      payload: (event.payload ?? {}) as never,
      correlationId: event.correlationId ?? null
    });
  }
}
