import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import { asc, eq } from 'drizzle-orm';
import * as schema from '../db/schema';
import type { MaintenanceTicketRow } from '../db/schema';
import { TENANT_DB, TenantDb } from '../db/tenant-db';
import { DomainError } from '@resmart/domain';
import type {
  CreateMaintenanceTicketRequest,
  MaintenanceState,
  MaintenanceTicketDto,
  UpdateMaintenanceTicketRequest
} from '@resmart/contracts';
import { AuditService } from '../audit/audit.service';

/** Allowed lifecycle: open → in_progress → resolved. Resolved is terminal. */
const TRANSITIONS: Record<MaintenanceState, MaintenanceState[]> = {
  open: ['in_progress', 'resolved'],
  in_progress: ['resolved'],
  resolved: []
};

export function toTicketDto(row: MaintenanceTicketRow): MaintenanceTicketDto {
  return {
    id: row.id,
    roomId: row.roomId,
    title: row.title,
    description: row.description,
    priority: row.priority,
    state: row.state,
    reportedBy: row.reportedBy,
    assignedTo: row.assignedTo,
    resolution: row.resolution,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    resolvedAt: row.resolvedAt ? row.resolvedAt.toISOString() : null
  };
}

/**
 * Maintenance tickets (T1.6, FR-18). A defect is tracked with its priority and
 * must carry a resolution to be closed: no ticket disappears without a reason.
 */
@Injectable()
export class MaintenanceService {
  constructor(
    @Inject(TENANT_DB) private readonly tenantDb: TenantDb,
    private readonly audit: AuditService
  ) {}

  async list(tenantId: string, state?: MaintenanceState): Promise<MaintenanceTicketDto[]> {
    return this.tenantDb.withTenant(tenantId, async (db) => {
      const rows = await db
        .select()
        .from(schema.maintenanceTickets)
        .where(state ? eq(schema.maintenanceTickets.state, state) : undefined)
        .orderBy(asc(schema.maintenanceTickets.priority), asc(schema.maintenanceTickets.createdAt));
      return rows.map(toTicketDto);
    });
  }

  async create(tenantId: string, actorId: string | undefined, body: CreateMaintenanceTicketRequest): Promise<MaintenanceTicketDto> {
    return this.tenantDb.withTenantTx(tenantId, async (db) => {
      if (body.roomId) {
        const [room] = await db.select({ id: schema.rooms.id }).from(schema.rooms).where(eq(schema.rooms.id, body.roomId));
        if (!room) throw new NotFoundException({ code: 'NOT_FOUND', message: `room ${body.roomId} not found` });
      }

      const [row] = await db
        .insert(schema.maintenanceTickets)
        .values({
          tenantId,
          roomId: body.roomId ?? null,
          title: body.title,
          description: body.description,
          priority: body.priority ?? 2,
          state: 'open',
          reportedBy: actorId ?? null
        })
        .returning();
      if (!row) throw new DomainError('INTERNAL', 'ticket insert returned no row');

      await this.audit.log(db, tenantId, {
        entityType: 'maintenance',
        entityId: row.id,
        action: 'maintenance.created',
        reason: `${row.title} (priorità ${row.priority})`,
        actorId
      });
      return toTicketDto(row);
    });
  }

  async update(tenantId: string, actorId: string | undefined, id: string, body: UpdateMaintenanceTicketRequest): Promise<MaintenanceTicketDto> {
    return this.tenantDb.withTenantTx(tenantId, async (db) => {
      const [row] = await db.select().from(schema.maintenanceTickets).where(eq(schema.maintenanceTickets.id, id)).for('update');
      if (!row) throw new NotFoundException({ code: 'NOT_FOUND', message: `ticket ${id} not found` });

      const nextState = body.state ?? row.state;
      if (nextState !== row.state && !TRANSITIONS[row.state].includes(nextState)) {
        throw new DomainError(`${row.state} → ${nextState} is not allowed`, 'MAINTENANCE_TRANSITION_FORBIDDEN');
      }
      if (nextState === 'resolved' && !(body.resolution ?? row.resolution)) {
        throw new DomainError('a ticket cannot be resolved without a resolution note', 'MAINTENANCE_RESOLUTION_REQUIRED');
      }
      const assignee = body.assignedTo ?? null;
      if (assignee) {
        const [user] = await db
          .select({ id: schema.users.id })
          .from(schema.users)
          .where(eq(schema.users.id, assignee));
        if (!user) throw new NotFoundException({ code: 'NOT_FOUND', message: `user ${body.assignedTo} not found` });
      }

      const now = new Date();
      const [updated] = await db
        .update(schema.maintenanceTickets)
        .set({
          state: nextState,
          resolution: body.resolution ?? row.resolution,
          assignedTo: body.assignedTo !== undefined ? body.assignedTo : row.assignedTo,
          resolvedAt: nextState === 'resolved' ? now : row.resolvedAt,
          updatedAt: now
        })
        .where(eq(schema.maintenanceTickets.id, id))
        .returning();
      if (!updated) throw new DomainError('INTERNAL', 'ticket update returned no row');

      if (nextState !== row.state) {
        await this.audit.log(db, tenantId, {
          entityType: 'maintenance',
          entityId: id,
          action: `maintenance.${nextState}`,
          reason: body.resolution ?? row.resolution ?? undefined,
          actorId
        });
      }
      return toTicketDto(updated);
    });
  }
}
