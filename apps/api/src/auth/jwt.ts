import jwt from 'jsonwebtoken';

function secret(): string {
  const s = process.env.JWT_SECRET;
  if (!s) throw new Error('JWT_SECRET is not set');
  return s;
}

/**
 * Token payload. `role` is the user's role in THIS tenant (spec §2.2: roles are
 * a configurable model, checked server-side per operation — never in the client).
 */
export interface UserTokenPayload {
  tenantId: string;
  userId: string;
  role: string; // UserRole from @resmart/contracts
}

export function signUserToken(payload: UserTokenPayload): string {
  return jwt.sign(payload, secret(), { expiresIn: '12h' });
}

export function verifyUserToken(token: string): UserTokenPayload | null {
  try {
    const payload = jwt.verify(token, secret());
    if (typeof payload === 'string') return null;
    const p = payload as Partial<UserTokenPayload>;
    if (typeof p.tenantId !== 'string' || typeof p.userId !== 'string' || typeof p.role !== 'string') return null;
    return { tenantId: p.tenantId, userId: p.userId, role: p.role };
  } catch {
    return null;
  }
}
