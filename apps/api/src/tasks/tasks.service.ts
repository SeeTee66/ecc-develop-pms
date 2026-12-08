import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import { and, eq } from 'drizzle-orm';
import * as schema from '../db/schema';
import type { TaskRow } from '../db/schema';
import { TENANT_DB, TenantDb } from '../db/tenant-db';
import { DomainError } from '@resmart/domain';
import type { AssignTaskRequest, CompleteTaskRequest, CreateTaskRequest, TaskDto, TaskState } from '@resmart/contracts';
import { AuditService } from '../audit/audit.service';

type Db = Parameters<Parameters<TenantDb['withTenantTx']>[1]>[0];

export function toTaskDto(row: TaskRow): TaskDto {
  return {
    id: row.id,
    roomId: row.roomId,
    stayId: row.stayId,
    type: row.taskType,
    state: row.state,
    origin: row.origin,
    title: row.title,
    assignedTo: row.assignedTo,
    notes: row.notes,
    dueDate: row.dueDate,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    completedAt: row.completedAt ? row.completedAt.toISOString() : null
  };
}

/**
 * Operational tasks (T1.5, FR-19). A check-out creates the cleaning task in the
 * same transaction that finishes the stay (see StayService), so the queue is
 * never stale. Assignment and completion are explicit, audited steps.
 */
@Injectable()
export class TasksService {
  constructor(
    @Inject(TENANT_DB) private readonly tenantDb: TenantDb,
    private readonly audit: AuditService
  ) {}

  async list(tenantId: string, state?: TaskState): Promise<TaskDto[]> {
    return this.tenantDb.withTenant(tenantId, async (db) => {
      const rows = await db
        .select()
        .from(schema.tasks)
        .where(state ? eq(schema.tasks.state, state) : undefined)
        .orderBy(schema.tasks.createdAt);
      return rows.map(toTaskDto);
    });
  }

  async create(tenantId: string, actorId: string | undefined, body: CreateTaskRequest): Promise<TaskDto> {
    return this.tenantDb.withTenantTx(tenantId, async (db) => {
      const [room] = await db.select().from(schema.rooms).where(eq(schema.rooms.id, body.roomId));
      if (!room) throw new NotFoundException({ code: 'NOT_FOUND', message: `room ${body.roomId} not found` });

      const [row] = await db
        .insert(schema.tasks)
        .values({
          tenantId,
          roomId: body.roomId,
          taskType: body.type,
          origin: 'manual',
          title: body.title,
          notes: body.notes ?? null,
          dueDate: body.dueDate ?? null
        })
        .returning();
      if (!row) throw new DomainError('INTERNAL', 'task insert returned no row');

      await this.audit.log(db, tenantId, {
        entityType: 'task',
        entityId: row.id,
        action: 'task.created',
        reason: body.title,
        actorId
      });
      return toTaskDto(row);
    });
  }

  async assign(tenantId: string, actorId: string | undefined, id: string, body: AssignTaskRequest): Promise<TaskDto> {
    return this.tenantDb.withTenantTx(tenantId, async (db) => {
      const [row] = await db.select().from(schema.tasks).where(eq(schema.tasks.id, id)).for('update');
      if (!row) throw new NotFoundException({ code: 'NOT_FOUND', message: `task ${id} not found` });
      if (row.state === 'done') throw new DomainError('task is already completed', 'TASK_CLOSED');

      // Column-level read: the app role can never fetch password_hash (grant 0010).
      const [user] = await db
        .select({ id: schema.users.id, name: schema.users.name })
        .from(schema.users)
        .where(eq(schema.users.id, body.userId));
      if (!user) throw new NotFoundException({ code: 'NOT_FOUND', message: `user ${body.userId} not found` });

      const [updated] = await db
        .update(schema.tasks)
        .set({ assignedTo: user.id, state: row.state === 'pending' ? 'in_progress' : row.state, updatedAt: new Date() })
        .where(eq(schema.tasks.id, id))
        .returning();
      if (!updated) throw new DomainError('INTERNAL', 'task update returned no row');

      await this.audit.log(db, tenantId, {
        entityType: 'task',
        entityId: id,
        action: 'task.assigned',
        reason: `assigned to ${user.name}`,
        actorId
      });
      return toTaskDto(updated);
    });
  }

  async complete(tenantId: string, actorId: string | undefined, id: string, body: CompleteTaskRequest): Promise<TaskDto> {
    return this.tenantDb.withTenantTx(tenantId, async (db) => {
      const [row] = await db.select().from(schema.tasks).where(eq(schema.tasks.id, id)).for('update');
      if (!row) throw new NotFoundException({ code: 'NOT_FOUND', message: `task ${id} not found` });
      if (row.state === 'done') throw new DomainError('task is already completed', 'TASK_CLOSED');

      const now = new Date();
      const [updated] = await db
        .update(schema.tasks)
        .set({ state: 'done', completedAt: now, updatedAt: now, notes: body.notes ?? row.notes })
        .where(eq(schema.tasks.id, id))
        .returning();
      if (!updated) throw new DomainError('INTERNAL', 'task update returned no row');

      await this.audit.log(db, tenantId, {
        entityType: 'task',
        entityId: id,
        action: 'task.completed',
        reason: body.notes,
        actorId
      });
      return toTaskDto(updated);
    });
  }

  /** Used by the stay check-out hook: one cleaning task per departure, in the same transaction. */
  async createCheckoutTask(db: Db, tenantId: string, stayId: string, roomId: string, actorId: string | undefined): Promise<void> {
    const [existing] = await db
      .select({ id: schema.tasks.id })
      .from(schema.tasks)
      .where(and(eq(schema.tasks.stayId, stayId), eq(schema.tasks.origin, 'checkout')));
    if (existing) return;

    const [row] = await db
      .insert(schema.tasks)
      .values({
        tenantId,
        roomId,
        stayId,
        taskType: 'cleaning',
        origin: 'checkout',
        title: 'Pulizia post check-out',
        notes: 'Generata automaticamente al check-out'
      })
      .returning();
    if (row) {
      await this.audit.log(db, tenantId, {
        entityType: 'task',
        entityId: row.id,
        action: 'task.created',
        reason: 'check-out',
        actorId
      });
    }
  }
}
