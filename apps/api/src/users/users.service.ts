import { ConflictException, Inject, Injectable } from '@nestjs/common';
import * as bcrypt from 'bcryptjs';
import { asc, eq } from 'drizzle-orm';
import * as schema from '../db/schema';
import { TENANT_DB, TenantDb } from '../db/tenant-db';
import type { CreateUserRequest, UserDto } from '@resmart/contracts';
import { AuditService } from '../audit/audit.service';

type UserRow = { id: string; email: string; name: string; role: UserDto['role']; createdAt: Date };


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
    createdAt: row.createdAt.toISOString()
  };
}


/**
 * Staff accounts (FR-25-02, partial slice). An administrator creates the users of
 * the property and picks the role; the role itself is the configurable model of
 * spec §2.2 and is enforced per operation by the RolesGuard, never implied here.
 * The password is hashed with bcrypt and never read back (no SELECT on the hash).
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
        .select({
          id: schema.users.id,
          email: schema.users.email,
          name: schema.users.name,
          role: schema.users.role,
          createdAt: schema.users.createdAt
        })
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
          .returning({
            id: schema.users.id,
            email: schema.users.email,
            name: schema.users.name,
            role: schema.users.role,
            createdAt: schema.users.createdAt
          });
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
}

