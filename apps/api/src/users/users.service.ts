import { ConflictException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { createHash, randomBytes } from 'node:crypto';
import * as bcrypt from 'bcryptjs';
import { and, asc, desc, eq, sql } from 'drizzle-orm';
import * as schema from '../db/schema';
import { TENANT_DB, TenantDb } from '../db/tenant-db';
import type {
  CreateUserInviteRequest,
  CreateUserRequest,
  UpdateUserStatusRequest,
  UserDto,
  UserInviteCreatedDto,
  UserInviteDto,
  UserSessionDto,
  UserSessionsRevokedDto,
  RevokeUserSessionsRequest
} from '@resmart/contracts';
import { AuditService } from '../audit/audit.service';
import { EmailsService } from '../emails/emails.service';

/** Invitation lifetime: a week is enough to hand the link over, long enough not to chase. */
const INVITE_TTL_MS = 7 * 24 * 60 * 60 * 1000;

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
    private readonly audit: AuditService,
    private readonly emails: EmailsService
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

  // ── Staff invitations (FR-25-02) ────────────────────────────────────────

  // ── Staff sessions (FR-25-02, NFR-02) ──────────────────────────────────

  /**
   * Sessions of a staff account, newest first. Read with the tenant GUC: RLS
   * already limits the rows to this property; the user must still belong to it
   * or the answer is 404 (no existence leak across tenants).
   */
  async listSessions(tenantId: string, userId: string): Promise<UserSessionDto[]> {
    return this.tenantDb.withTenant(tenantId, async (db) => {
      const [target] = await db
        .select({ id: schema.users.id })
        .from(schema.users)
        .where(and(eq(schema.users.tenantId, tenantId), eq(schema.users.id, userId)))
        .limit(1);
      if (!target) throw new NotFoundException({ code: 'NOT_FOUND', message: 'user not found' });
      const rows = await db
        .select({
          id: schema.userSessions.id,
          issuedAt: schema.userSessions.issuedAt,
          expiresAt: schema.userSessions.expiresAt,
          revokedAt: schema.userSessions.revokedAt
        })
        .from(schema.userSessions)
        .where(and(eq(schema.userSessions.tenantId, tenantId), eq(schema.userSessions.userId, userId)))
        .orderBy(desc(schema.userSessions.issuedAt));
      const now = Date.now();
      return rows.map((row) => ({
        id: row.id,
        issuedAt: row.issuedAt.toISOString(),
        expiresAt: row.expiresAt.toISOString(),
        revokedAt: row.revokedAt ? row.revokedAt.toISOString() : null,
        status: row.revokedAt ? 'revoked' : row.expiresAt.getTime() <= now ? 'expired' : 'active'
      }));
    });
  }

  /**
   * Revoke one session of a colleague, or every live one when sessionId is
   * omitted (FR-25-02, NFR-02). The account stays active: the colleague signs
   * in again and keeps working. Revoking an already dead session is refused
   * with SESSION_ALREADY_REVOKED so the operator knows nothing changed.
   */
  async revokeSessions(
    tenantId: string,
    actorId: string | undefined,
    userId: string,
    body: RevokeUserSessionsRequest
  ): Promise<UserSessionsRevokedDto> {
    return this.tenantDb.withTenantTx(tenantId, async (db) => {
      const [target] = await db
        .select({ id: schema.users.id })
        .from(schema.users)
        .where(and(eq(schema.users.tenantId, tenantId), eq(schema.users.id, userId)))
        .limit(1);
      if (!target) throw new NotFoundException({ code: 'NOT_FOUND', message: 'user not found' });

      if (body.sessionId) {
        const [session] = await db
          .select({
            id: schema.userSessions.id,
            revokedAt: schema.userSessions.revokedAt
          })
          .from(schema.userSessions)
          .where(
            and(
              eq(schema.userSessions.id, body.sessionId),
              eq(schema.userSessions.tenantId, tenantId),
              eq(schema.userSessions.userId, userId)
            )
          )
          .limit(1);
        if (!session) throw new NotFoundException({ code: 'NOT_FOUND', message: 'session not found' });
        if (session.revokedAt) {
          throw new ConflictException({ code: 'SESSION_ALREADY_REVOKED', message: 'session already revoked' });
        }
        await db
          .update(schema.userSessions)
          .set({ revokedAt: sql`now()` })
          .where(eq(schema.userSessions.id, session.id));
        await this.audit.log(db, tenantId, {
          entityType: 'user',
          entityId: userId,
          action: 'user.session_revoked',
          reason: 'admin: ' + body.reason + ' (' + session.id + ')',
          actorId
        });
        return { revoked: 1, sessionIds: [session.id] };
      }

      const live = await db
        .select({ id: schema.userSessions.id })
        .from(schema.userSessions)
        .where(
          and(
            eq(schema.userSessions.tenantId, tenantId),
            eq(schema.userSessions.userId, userId),
            sql`${schema.userSessions.revokedAt} is null`,
            sql`${schema.userSessions.expiresAt} > now()`
          )
        );
      if (live.length === 0) return { revoked: 0, sessionIds: [] };
      const sessionIds = live.map((row) => row.id);
      await db
        .update(schema.userSessions)
        .set({ revokedAt: sql`now()` })
        .where(
          and(
            eq(schema.userSessions.tenantId, tenantId),
            eq(schema.userSessions.userId, userId),
            sql`${schema.userSessions.revokedAt} is null`,
            sql`${schema.userSessions.expiresAt} > now()`
          )
        );
      await this.audit.log(db, tenantId, {
        entityType: 'user',
        entityId: userId,
        action: 'user.sessions_revoked',
        reason: body.reason,
        actorId
      });
      return { revoked: sessionIds.length, sessionIds };
    });
  }


  /** One-time token for the acceptance link; only the SHA-256 is stored. */
  private static inviteToken(): { token: string; hash: string } {
    const token = randomBytes(32).toString('base64url');
    return { token, hash: createHash('sha256').update(token).digest('hex') };
  }

  private static inviteStatus(row: { acceptedAt: Date | null; revokedAt: Date | null; expiresAt: Date }): UserInviteDto['status'] {
    if (row.acceptedAt) return 'accepted';
    if (row.revokedAt) return 'revoked';
    if (row.expiresAt.getTime() <= Date.now()) return 'expired';
    return 'pending';
  }

  private static toInviteDto(row: {
    id: string;
    email: string;
    name: string;
    role: UserInviteDto['role'];
    acceptedAt: Date | null;
    revokedAt: Date | null;
    expiresAt: Date;
    createdAt: Date;
  }): UserInviteDto {
    return {
      id: row.id,
      email: row.email,
      name: row.name,
      role: row.role,
      status: UsersService.inviteStatus(row),
      expiresAt: row.expiresAt.toISOString(),
      createdAt: row.createdAt.toISOString()
    };
  }

  private static inviteBaseUrl(): string {
    return process.env.WEB_APP_URL ?? process.env.PUBLIC_APP_URL ?? 'http://localhost:3200';
  }

  /**
   * Invite a colleague (FR-25-02): the administrator picks identity and role,
   * the person picks the password. A new invite replaces the pending one for the
   * same email (the partial unique index keeps one live invitation).
   */
  async createInvite(
    tenantId: string,
    actorId: string | undefined,
    body: CreateUserInviteRequest
  ): Promise<UserInviteCreatedDto> {
    const email = body.email.trim().toLowerCase();
    const { token, hash } = UsersService.inviteToken();
    const expiresAt = new Date(Date.now() + INVITE_TTL_MS);
    const acceptPath = '/invite/' + token;

    const created = await this.tenantDb.withTenantTx(tenantId, async (db) => {
      const [existingUser] = await db
        .select({ id: schema.users.id })
        .from(schema.users)
        .where(eq(schema.users.email, email))
        .limit(1);
      if (existingUser) {
        throw new ConflictException({ code: 'USER_EMAIL_TAKEN', message: 'email already registered' });
      }
      // Supersede a previous pending invite for the same address.
      await db
        .update(schema.userInvites)
        .set({ revokedAt: sql`now()` })
        .where(
          sql`${schema.userInvites.tenantId} = ${tenantId} and ${schema.userInvites.email} = ${email}
              and ${schema.userInvites.acceptedAt} is null and ${schema.userInvites.revokedAt} is null`
        );
      const [row] = await db
        .insert(schema.userInvites)
        .values({
          tenantId,
          email,
          name: body.name.trim(),
          role: body.role,
          tokenHash: hash,
          expiresAt,
          createdBy: actorId ?? null
        })
        .returning({
          id: schema.userInvites.id,
          email: schema.userInvites.email,
          name: schema.userInvites.name,
          role: schema.userInvites.role,
          acceptedAt: schema.userInvites.acceptedAt,
          revokedAt: schema.userInvites.revokedAt,
          expiresAt: schema.userInvites.expiresAt,
          createdAt: schema.userInvites.createdAt
        });
      await this.audit.log(db, tenantId, {
        entityType: 'user',
        entityId: row!.id,
        action: 'user.invited',
        reason: email + ' (' + body.role + ')',
        actorId
      });
      return row!;
    });

    // Email is best effort: the invite row is the source of truth and the admin
    // gets the acceptance path back even when the provider is sandbox.
    await this.emails.sendStaffInvite(tenantId, {
      to: email,
      name: created.name,
      roleLabel: created.role,
      acceptUrl: UsersService.inviteBaseUrl() + acceptPath,
      expiresOn: created.expiresAt.toISOString().slice(0, 10)
    });

    return { ...UsersService.toInviteDto(created), acceptPath };
  }

  async listInvites(tenantId: string): Promise<UserInviteDto[]> {
    return this.tenantDb.withTenant(tenantId, async (db) => {
      const rows = await db
        .select({
          id: schema.userInvites.id,
          email: schema.userInvites.email,
          name: schema.userInvites.name,
          role: schema.userInvites.role,
          acceptedAt: schema.userInvites.acceptedAt,
          revokedAt: schema.userInvites.revokedAt,
          expiresAt: schema.userInvites.expiresAt,
          createdAt: schema.userInvites.createdAt
        })
        .from(schema.userInvites)
        .where(eq(schema.userInvites.tenantId, tenantId))
        .orderBy(desc(schema.userInvites.createdAt));
      return rows.map((row) => UsersService.toInviteDto(row));
    });
  }

  async revokeInvite(tenantId: string, actorId: string | undefined, inviteId: string): Promise<UserInviteDto> {
    return this.tenantDb.withTenantTx(tenantId, async (db) => {
      const [row] = await db
        .update(schema.userInvites)
        .set({ revokedAt: sql`now()` })
        .where(
          sql`${schema.userInvites.id} = ${inviteId} and ${schema.userInvites.tenantId} = ${tenantId}
              and ${schema.userInvites.acceptedAt} is null and ${schema.userInvites.revokedAt} is null`
        )
        .returning({
          id: schema.userInvites.id,
          email: schema.userInvites.email,
          name: schema.userInvites.name,
          role: schema.userInvites.role,
          acceptedAt: schema.userInvites.acceptedAt,
          revokedAt: schema.userInvites.revokedAt,
          expiresAt: schema.userInvites.expiresAt,
          createdAt: schema.userInvites.createdAt
        });
      if (!row) {
        throw new NotFoundException({ code: 'NOT_FOUND', message: 'pending invite not found' });
      }
      await this.audit.log(db, tenantId, {
        entityType: 'user',
        entityId: row.id,
        action: 'user.invite_revoked',
        reason: row.email,
        actorId
      });
      return UsersService.toInviteDto(row);
    });
  }

  /**
   * Accept an invite (public route). The token is the only credential: it must
   * exist, be unexpired, unused and unrevoked. The account takes identity and
   * role from the invite and the password chosen by the person; the invite is
   * marked accepted in the same transaction, so the link cannot be reused.
   */
  async acceptInvite(token: string, password: string): Promise<UserDto> {
    const hash = createHash('sha256').update(token).digest('hex');
    const invite = await this.tenantDb.withAdmin(async (db) => {
      const [row] = await db
        .select()
        .from(schema.userInvites)
        .where(eq(schema.userInvites.tokenHash, hash))
        .limit(1);
      return row;
    });
    if (!invite) {
      throw new NotFoundException({ code: 'INVITE_INVALID', message: 'invitation not found' });
    }
    if (invite.acceptedAt) {
      throw new ConflictException({ code: 'INVITE_USED', message: 'invitation already accepted' });
    }
    if (invite.revokedAt) {
      throw new ConflictException({ code: 'INVITE_REVOKED', message: 'invitation has been revoked' });
    }
    if (invite.expiresAt.getTime() <= Date.now()) {
      throw new ConflictException({ code: 'INVITE_EXPIRED', message: 'invitation has expired' });
    }

    const passwordHash = await bcrypt.hash(password, 10);
    return this.tenantDb.withTenantTx(invite.tenantId, async (db) => {
      try {
        const [row] = await db
          .insert(schema.users)
          .values({
            tenantId: invite.tenantId,
            email: invite.email,
            name: invite.name,
            role: invite.role,
            passwordHash
          })
          .returning(userColumns);
        await db
          .update(schema.userInvites)
          .set({ acceptedAt: sql`now()` })
          .where(eq(schema.userInvites.id, invite.id));
        await this.audit.log(db, invite.tenantId, {
          entityType: 'user',
          entityId: row!.id,
          action: 'user.invite_accepted',
          reason: invite.email + ' (' + invite.role + ')',
          actorId: row!.id
        });
        return toDto(row!);
      } catch (error) {
        if (isUniqueViolation(error)) {
          throw new ConflictException({ code: 'USER_EMAIL_TAKEN', message: 'email already registered' });
        }
        throw error;
      }
    });
  }
}
