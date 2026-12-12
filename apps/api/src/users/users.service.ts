import { ConflictException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import * as bcrypt from 'bcryptjs';
import { and, asc, eq, sql } from 'drizzle-orm';
import * as schema from '../db/schema';
import { TENANT_DB, TenantDb } from '../db/tenant-db';
import type { CreateUserRequest, UpdateUserStatusRequest, UserDto } from '@resmart/contracts';
import { AuditService } from '../audit/audit.service';

type UserRow = {
  id: string;
  email: string;
  name: string;
  role: UserDto['role'];
  status: UserDto['status'];
  createdAt: Date;
};


/** Drizzle wraps driver errors: the SQLSTATE lives on the cause chain. */
function isUniqueViolation(error: unknown): boolean {
  let current: unknown = error;
  for (let depth = 0; depth < 4 && current; depth += 1) {
    if ((current as { code?: string }).code === '23505') return true;
    current = (current as { cause?: unknown }).cause;
  }
  return false;
}

function toDto(row: UserRow): UserDto {
  return {
    id: row.id,
    email: row.email,
    name: row.name,
    role: row.role,
    status: row.status,
    createdAt: row.createdAt.toISOString()
  };
}

const userColumns = {
  id: schema.users.id,
  email: schema.users.email,
  name: schema.users.name,
  role: schema.users.role,
  status: schema.users.status,
  createdAt: schema.users.createdAt
};

/**
 * Staff accounts (FR-25-02). An administrator creates the users of the property,
 * picks the role and disables/reactivates them; the role itself is the
 * configurable model of spec §2.2 and is enforced per operation by the
 * RolesGuard, never implied here. The password is bcrypt-hashed and never read
 * back (no SELECT on the hash).
 *
 * Deactivation is a lifecycle change, not a deletion: it keeps the identity for
 * the audit trail, blocks login (`ACCOUNT_DISABLED`) and revokes the tokens the
 * account already holds (users.sessions_valid_after).
 */
@Injectable()
export class UsersService {
  constructor(
    @Inject(TENANT_DB) private readonly tenantDb: TenantDb,
    private readonly audit: AuditService
  ) {}

  async list(tenantId: string): Promise<UserDto[]> {
    return this.tenantDb.withTenant(tenantId, async (db) => {
      const rows = await db
        .select(userColumns)
        .from(schema.users)
        .where(eq(schema.users.tenantId, tenantId))
        .orderBy(asc(schema.users.name), asc(schema.users.email));
      return rows.map(toDto);
    });
  }

  async create(tenantId: string, actorId: string | undefined, body: CreateUserRequest): Promise<UserDto> {
    const email = body.email.trim().toLowerCase();
    const passwordHash = await bcrypt.hash(body.password, 10);
    return this.tenantDb.withTenantTx(tenantId, async (db) => {
      try {
        const [row] = await db
          .insert(schema.users)
          .values({
            tenantId,
            email,
            name: body.name.trim(),
            role: body.role,
            passwordHash
          })
          .returning(userColumns);
        await this.audit.log(db, tenantId, {
          entityType: 'user',
          entityId: row!.id,
          action: 'user.created',
          reason: row!.email + ' (' + row!.role + ')',
          actorId
        });
        return toDto(row!);
      } catch (error) {
        // users.email is globally unique (0003): another tenant may already use it.
        if (isUniqueViolation(error)) {
          throw new ConflictException({ code: 'USER_EMAIL_TAKEN', message: 'email already registered' });
        }
        throw error;
      }
    });
  }

  /**
   * Disable or reactivate a staff account (FR-25-02). Disabling blocks login and
   * revokes every live session of the account in the same transaction; the row
   * and the audit trail stay (no deletion). Re-enabling does not resurrect the
   * sessions revoked before: the operator signs in again.
   *
   * Safety invariant: whoever may disable accounts is an active admin
   * (users.manage is admin-only) and cannot disable itself, so at least one
   * active administrator always remains — no further "last admin" rule is needed.
   */
  async setStatus(
    tenantId: string,
    actorId: string | undefined,
    userId: string,
    body: UpdateUserStatusRequest
  ): Promise<UserDto> {
    return this.tenantDb.withTenantTx(tenantId, async (db) => {
      const [target] = await db
        .select(userColumns)
        .from(schema.users)
        .where(and(eq(schema.users.tenantId, tenantId), eq(schema.users.id, userId)))
        .limit(1);
      if (!target) {
        throw new NotFoundException({ code: 'NOT_FOUND', message: 'user not found' });
      }
      // Idempotent: the same status twice is a no-op, no duplicate audit row.
      if (target.status === body.status) return toDto(target);
      if (body.status === 'disabled' && target.id === actorId) {
        throw new ConflictException({ code: 'USER_SELF_DISABLE', message: 'a user cannot disable their own account' });
      }

      const [row] = await db
        .update(schema.users)
        .set(
          body.status === 'disabled'
            ? { status: 'disabled', disabledAt: sql`now()` }
            : { status: 'active', disabledAt: null }
        )
        .where(and(eq(schema.users.tenantId, tenantId), eq(schema.users.id, userId)))
        .returning(userColumns);

      if (body.status === 'disabled') {
        await db
          .update(schema.userSessions)
          .set({ revokedAt: sql`now()` })
          .where(sql`${schema.userSessions.userId} = ${userId} and ${schema.userSessions.revokedAt} is null`);
      }

      await this.audit.log(db, tenantId, {
        entityType: 'user',
        entityId: userId,
        action: body.status === 'disabled' ? 'user.disabled' : 'user.enabled',
        reason: body.reason,
        actorId
      });
      return toDto(row!);
    });
  }
}
