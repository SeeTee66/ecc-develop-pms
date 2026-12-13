import { Inject, Injectable, UnauthorizedException } from '@nestjs/common';
import * as bcrypt from 'bcryptjs';
import { createHash } from 'node:crypto';
import { and, eq, isNull } from 'drizzle-orm';
import * as schema from '../db/schema';
import { TENANT_DB, TenantDb } from '../db/tenant-db';
import { decryptSecret, encryptSecret } from '../integrations/secrets';
import { generateRecoveryCodes, generateTotpSecret, otpauthUri, verifyTotp } from './totp';

export interface MfaSetup {
  secret: string;
  otpauthUri: string;
}

export interface MfaStatus {
  enabled: boolean;
  pending: boolean;
  recoveryCodesLeft: number;
}

function sha256(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

/**
 * TOTP second factor (FR-25-02, NFR-02).
 * - enrolment is two-step: setup stores a *pending* secret, enable proves the
 *   user's authenticator works before the factor becomes active;
 * - the secret is encrypted at rest, never returned after enrolment;
 * - recovery codes are hashed, shown once, and consumed single-use; they are the
 *   documented way back in if the phone is lost.
 */
@Injectable()
export class MfaService {
  constructor(@Inject(TENANT_DB) private readonly tenantDb: TenantDb) {}

  async status(tenantId: string, userId: string): Promise<MfaStatus> {
    return this.tenantDb.withTenant(tenantId, async (db) => {
      const [row] = await db.select().from(schema.userMfa).where(eq(schema.userMfa.userId, userId));
      const codes = await db
        .select({ id: schema.userRecoveryCodes.id })
        .from(schema.userRecoveryCodes)
        .where(and(eq(schema.userRecoveryCodes.userId, userId), isNull(schema.userRecoveryCodes.usedAt)));
      return { enabled: Boolean(row?.enabledAt), pending: Boolean(row && !row.enabledAt), recoveryCodesLeft: codes.length };
    });
  }

  async setup(tenantId: string, userId: string, email: string): Promise<MfaSetup> {
    const secret = generateTotpSecret();
    await this.tenantDb.withTenantTx(tenantId, async (db) => {
      await db
        .insert(schema.userMfa)
        .values({ userId, tenantId, secretEnc: encryptSecret(secret) })
        .onConflictDoUpdate({
          target: schema.userMfa.userId,
          set: { secretEnc: encryptSecret(secret), enabledAt: null }
        });
    });
    return { secret, otpauthUri: otpauthUri(secret, email) };
  }

  async enable(tenantId: string, userId: string, code: string): Promise<{ recoveryCodes: string[] }> {
    return this.tenantDb.withTenantTx(tenantId, async (db) => {
      const [row] = await db.select().from(schema.userMfa).where(eq(schema.userMfa.userId, userId));
      if (!row) throw new UnauthorizedException({ code: 'MFA_NOT_SETUP', message: 'start the enrolment first' });
      const secret = decryptSecret(row.secretEnc);
      if (!verifyTotp(secret, code)) throw new UnauthorizedException({ code: 'MFA_INVALID_CODE', message: 'invalid authenticator code' });

      await db.update(schema.userMfa).set({ enabledAt: new Date() }).where(eq(schema.userMfa.userId, userId));
      // Re-enrolment invalidates the old recovery set.
      await db.delete(schema.userRecoveryCodes).where(eq(schema.userRecoveryCodes.userId, userId));

      const codes = generateRecoveryCodes(8);
      for (const plain of codes) {
        await db.insert(schema.userRecoveryCodes).values({ tenantId, userId, codeHash: sha256(plain) });
      }
      return { recoveryCodes: codes };
    });
  }

  async disable(tenantId: string, userId: string, password: string): Promise<{ disabled: true }> {
    // The password hash is readable only by the admin pool (column grants on `users`
    // deliberately exclude it), so the proof happens there and the deletes in the
    // tenant transaction.
    const [user] = await this.tenantDb.withAdmin(async (db) => db.select().from(schema.users).where(eq(schema.users.id, userId)).limit(1));
    if (!user || !(await bcrypt.compare(password, user.passwordHash))) {
      throw new UnauthorizedException({ code: 'INVALID_CREDENTIALS', message: 'password is required to disable MFA' });
    }
    return this.tenantDb.withTenantTx(tenantId, async (db) => {
      await db.delete(schema.userMfa).where(eq(schema.userMfa.userId, userId));
      await db.delete(schema.userRecoveryCodes).where(eq(schema.userRecoveryCodes.userId, userId));
      return { disabled: true };
    });
  }

  async isEnabled(tenantId: string, userId: string): Promise<boolean> {
    return this.tenantDb.withTenant(tenantId, async (db) => {
      const [row] = await db.select({ enabledAt: schema.userMfa.enabledAt }).from(schema.userMfa).where(eq(schema.userMfa.userId, userId));
      return Boolean(row?.enabledAt);
    });
  }

  /** Login-time check: a TOTP code or a single-use recovery code. Never both silently. */
  async verify(tenantId: string, userId: string, code: string): Promise<boolean> {
    return this.tenantDb.withTenantTx(tenantId, async (db) => {
      const [row] = await db.select().from(schema.userMfa).where(eq(schema.userMfa.userId, userId));
      if (!row?.enabledAt) return true; // factor not enrolled: nothing to check

      if (verifyTotp(decryptSecret(row.secretEnc), code)) return true;

      const [recovery] = await db
        .select()
        .from(schema.userRecoveryCodes)
        .where(and(eq(schema.userRecoveryCodes.userId, userId), eq(schema.userRecoveryCodes.codeHash, sha256(code.trim().toUpperCase())), isNull(schema.userRecoveryCodes.usedAt)));
      if (!recovery) return false;
      await db.update(schema.userRecoveryCodes).set({ usedAt: new Date() }).where(eq(schema.userRecoveryCodes.id, recovery.id));
      return true;
    });
  }
}
