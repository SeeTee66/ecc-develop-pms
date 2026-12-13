import jwt from 'jsonwebtoken';

function secret(): string {
  const s = process.env.JWT_SECRET;
  if (!s) throw new Error('JWT_SECRET is not set');
  return s;
}

/** Token lifetime; kept in one place so the session row uses the same horizon. */
export const SESSION_TTL_MS = 12 * 60 * 60 * 1000;

/**
 * Token payload. `role` is the user's role in THIS tenant (spec §2.2: roles are
 * a configurable model, checked server-side per operation — never in the client).
 * `sid` identifies the login session row (FR-25-02): revocation is a server-side
 * fact, not a property of the signature.
 */
export interface UserTokenPayload {
  tenantId: string;
  userId: string;
  role: string; // UserRole from @resmart/contracts
  sid: string;
}

export function signUserToken(payload: UserTokenPayload): string {
  return jwt.sign(payload, secret(), { expiresIn: '12h' });
}

/**
 * Short-lived half-token: password already verified, second factor still missing.
 * It grants nothing (the guard refuses it) and expires in 5 minutes.
 */
export interface MfaChallengePayload {
  tenantId: string;
  userId: string;
  purpose: 'mfa';
}

export function signMfaChallenge(payload: Omit<MfaChallengePayload, 'purpose'>): string {
  return jwt.sign({ ...payload, purpose: 'mfa' }, secret(), { expiresIn: '5m' });
}

export function verifyMfaChallenge(token: string): Omit<MfaChallengePayload, 'purpose'> | null {
  try {
    const payload = jwt.verify(token, secret()) as Partial<MfaChallengePayload> & { purpose?: string };
    if (payload.purpose !== 'mfa' || typeof payload.tenantId !== 'string' || typeof payload.userId !== 'string') return null;
    return { tenantId: payload.tenantId, userId: payload.userId };
  } catch {
    return null;
  }
}

export function verifyUserToken(token: string): UserTokenPayload | null {
  try {
    const payload = jwt.verify(token, secret());
    if (typeof payload === 'string') return null;
    const p = payload as Partial<UserTokenPayload>;
    if (typeof p.tenantId !== 'string' || typeof p.userId !== 'string' || typeof p.role !== 'string') return null;
    // A token without a session id cannot be revoked: refuse it outright.
    if (typeof p.sid !== 'string') return null;
    return { tenantId: p.tenantId, userId: p.userId, role: p.role, sid: p.sid };
  } catch {
    return null;
  }
}
