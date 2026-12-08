import { Inject, Injectable, NotFoundException } from '@nestjs/common';

import { and, eq } from 'drizzle-orm';
import * as schema from '../db/schema';
import type { StayRow } from '../db/schema';
import { TENANT_DB, TenantDb } from '../db/tenant-db';
import type { CreateStayRequest, StayDto, UpdateStayStateRequest } from '@resmart/contracts';
import { assertTransitionStay } from '@resmart/domain';
import { DomainError } from '../common/errors';
import { AuditService } from '../audit/audit.service';
import { OutboxService } from '../events/outbox.service';
import { TasksService } from '../tasks/tasks.service';


export function toStayDto(row: StayRow): StayDto {
  return {
    id: row.id,
    reservationId: row.reservationId,
    roomId: row.roomId,
    state: row.state,
    checkInAt: row.checkInAt ? row.checkInAt.toISOString() : undefined,
    checkOutAt: row.checkOutAt ? row.checkOutAt.toISOString() : undefined
  };
}

@Injectable()
export class StayService {
  constructor(
    @Inject(TENANT_DB) private readonly tenantDb: TenantDb,
    private readonly audit: AuditService,
    private readonly outbox: OutboxService,
    private readonly tasks: TasksService
  ) {}

  /**
   * Open a stay from a CONFIRMED reservation (spec §3.1: the stay is a distinct
   * object; it inherits room + dates from its reservation). One stay per
   * reservation. The new stay starts `awaiting` — the guest is not in-house yet.
   */
  async create(tenantId: string, actorId: string | undefined, body: CreateStayRequest): Promise<StayDto> {
    return this.tenantDb.withTenantTx(tenantId, async (db) => {
      const [reservation] = await db.select().from(schema.reservations).where(eq(schema.reservations.id, body.reservationId)).for('update');
      if (!reservation) throw new NotFoundException({ code: 'NOT_FOUND', message: `reservation ${body.reservationId} not found` });
      if (reservation.state !== 'confirmed') {
        throw new DomainError('RESERVATION_NOT_CONFIRMED', `a stay can only be opened from a confirmed reservation (current state: ${reservation.state})`);
      }

      const [existing] = await db.select({ id: schema.stays.id }).from(schema.stays).where(eq(schema.stays.reservationId, body.reservationId));
      if (existing) throw new DomainError('STAY_EXISTS', 'an in-progress stay already exists for this reservation');

      const [row] = await db
        .insert(schema.stays)
        .values({
          tenantId,
          reservationId: reservation.id,
          roomId: reservation.roomId, // denormalized for planning queries
          checkIn: reservation.checkIn, // inherited from the reservation (contract)
          checkOut: reservation.checkOut,
          state: 'awaiting'
        })
        .returning();

      if (!row) throw new DomainError('INTERNAL', 'stay insert returned no row'); // unreachable: we just inserted it

      await this.audit.log(db, tenantId, { entityType: 'stay', entityId: row.id, action: 'stay.created', actorId });
      await this.outbox.publish(db, tenantId, {
        eventType: 'stay.created',
        aggregateId: row.id,
        payload: { reservationId: row.reservationId, roomId: row.roomId, state: row.state }
      });

      return toStayDto(row);
    });
  }

  /**
   * Move a stay through its state machine (spec §3.2): awaiting → in_house
   * (check-in) → finished (check-out).
   *
   * Check-in control: at most ONE in-house stay per room, always — a second
   * check-in into an occupied room is rejected (409). Check-out finishes the stay
   * and, if its reservation is still confirmed, completes it in the same
   * transaction (linked events share a correlation id).
   */
  async transition(tenantId: string, actorId: string | undefined, id: string, body: UpdateStayStateRequest): Promise<StayDto> {
    return this.tenantDb.withTenantTx(tenantId, async (db) => {
      const [row] = await db.select().from(schema.stays).where(eq(schema.stays.id, id)).for('update');
      if (!row) throw new NotFoundException({ code: 'NOT_FOUND', message: `stay ${id} not found` });

      assertTransitionStay(row.state, body.to); // DomainError → 409 STAY_TRANSITION_FORBIDDEN

      const now = new Date();
      if (body.to === 'in_house') {
        // Check-in control: the room must not already hold another in-house stay.
        const [occupant] = await db.select({ id: schema.stays.id }).from(schema.stays).where(and(eq(schema.stays.roomId, row.roomId), eq(schema.stays.state, 'in_house'))).for('update');
        if (occupant) throw new DomainError('ROOM_OCCUPIED', `room is already occupied by another in-house stay (${occupant.id})`);
      }

      const [updated] = await db
        .update(schema.stays)
        .set({ state: body.to, checkInAt: body.to === 'in_house' ? now : row.checkInAt, checkOutAt: body.to === 'finished' ? now : row.checkOutAt, updatedAt: now })
        .where(eq(schema.stays.id, id))
        .returning();

      if (!updated) throw new DomainError('INTERNAL', 'stay update returned no row'); // unreachable: row is locked

      const correlationId = crypto.randomUUID();
      await this.audit.log(db, tenantId, { entityType: 'stay', entityId: id, action: `stay.${body.to}`, reason: body.reason, actorId });
      await this.outbox.publish(db, tenantId, { eventType: `stay.${body.to}`, aggregateId: id, correlationId, payload: { reservationId: updated.reservationId, roomId: updated.roomId, state: body.to } });

      // Check-out completes the commercial object if it is still confirmed.
      if (body.to === 'finished') {
        // Housekeeping queue: created in the same transaction as the departure.
        await this.tasks.createCheckoutTask(db, tenantId, updated.id, updated.roomId, actorId);

        const [reservation] = await db.select().from(schema.reservations).where(eq(schema.reservations.id, updated.reservationId)).for('update');
        if (reservation && reservation.state === 'confirmed') {
          await db.update(schema.reservations).set({ state: 'completed', updatedAt: now }).where(eq(schema.reservations.id, reservation.id));
          await this.audit.log(db, tenantId, { entityType: 'reservation', entityId: reservation.id, action: 'reservation.completed', reason: body.reason ?? 'check-out completed the stay', actorId });
          await this.outbox.publish(db, tenantId, { eventType: 'reservation.completed', aggregateId: reservation.id, correlationId, payload: { roomId: reservation.roomId, state: 'completed' } });
        }
      }

      return toStayDto(updated);
    });
  }

  async list(tenantId: string): Promise<StayDto[]> {
    return this.tenantDb.withTenant(tenantId, async (db) => {
      const rows = await db.select().from(schema.stays).orderBy(schema.stays.checkIn);
      return rows.map(toStayDto);
    });
  }

  async get(tenantId: string, id: string): Promise<StayDto> {
    return this.tenantDb.withTenant(tenantId, async (db) => {
      const [row] = await db.select().from(schema.stays).where(eq(schema.stays.id, id));
      if (!row) throw new NotFoundException({ code: 'NOT_FOUND', message: `stay ${id} not found` });
      return toStayDto(row);
    });
  }
}
