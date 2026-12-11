import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

/**
 * API keys and webhook secrets (T4.2, FR-25-04/05).
 * - API keys are never stored: only a SHA-256 hash plus a display prefix.
 * - Webhook signing secrets must be usable by the dispatcher, so they are
 *   encrypted at rest with AES-256-GCM using a key derived from the deployment
 *   secret (`SECRET_ENCRYPTION_KEY`, falling back to JWT_SECRET).
 * Nothing here logs or returns a secret except the explicit one-time creation.
 */

const API_KEY_PREFIX = 'rsk_';
const API_KEY_RE = /^rsk_([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})_([A-Za-z0-9_-]{20,})$/;

function encryptionKey(): Buffer {
  const material = process.env.SECRET_ENCRYPTION_KEY ?? process.env.JWT_SECRET ?? 'resmart-local-development-secret';
  return createHash('sha256').update(material).digest();
}

export function hashApiKey(key: string): string {
  return createHash('sha256').update(key).digest('hex');
}

/** Generate `rsk_<tenantId>_<random>`; the tenant id lets the guard scope RLS before lookup. */
export function generateApiKey(tenantId: string): string {
  return `${API_KEY_PREFIX}${tenantId}_${randomBytes(32).toString('base64url')}`;
}

export function parseApiKey(key: string): { tenantId: string; secret: string } | null {
  const match = API_KEY_RE.exec(key);
  if (!match) return null;
  return { tenantId: match[1]!, secret: match[2]! };
}

export function apiKeyDisplayPrefix(key: string): string {
  return `${key.slice(0, API_KEY_PREFIX.length + 8)}…${key.slice(-4)}`;
}

export function generateWebhookSecret(): string {
  return `whsec_${randomBytes(32).toString('base64url')}`;
}

export function webhookSecretHint(secret: string): string {
  return `…${secret.slice(-4)}`;
}

export function encryptSecret(plain: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', encryptionKey(), iv);
  const encrypted = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `v1:${iv.toString('base64url')}:${tag.toString('base64url')}:${encrypted.toString('base64url')}`;
}

export function decryptSecret(payload: string): string {
  const [version, ivPart, tagPart, dataPart] = payload.split(':');
  if (version !== 'v1' || !ivPart || !tagPart || !dataPart) throw new Error('unsupported webhook secret format');
  const decipher = createDecipheriv('aes-256-gcm', encryptionKey(), Buffer.from(ivPart, 'base64url'));
  decipher.setAuthTag(Buffer.from(tagPart, 'base64url'));
  return Buffer.concat([decipher.update(Buffer.from(dataPart, 'base64url')), decipher.final()]).toString('utf8');
}

/** `t=<unix>,v1=<hmac-sha256(secret, "<t>.<raw body>")>` — the receiver recomputes it. */
export function signWebhook(secret: string, timestamp: number, body: string): string {
  const digest = createHmac('sha256', secret).update(`${timestamp}.${body}`).digest('hex');
  return `t=${timestamp},v1=${digest}`;
}

/** Constant-time verification helper (used by tests and documented for receivers). */
export function verifyWebhookSignature(secret: string, header: string, body: string): boolean {
  const parts = new Map(header.split(',').map((p) => p.split('=') as [string, string]));
  const timestamp = Number(parts.get('t'));
  const provided = parts.get('v1');
  if (!Number.isFinite(timestamp) || !provided) return false;
  const expected = createHmac('sha256', secret).update(`${timestamp}.${body}`).digest('hex');
  const a = Buffer.from(expected, 'hex');
  const b = Buffer.from(provided, 'hex');
  return a.length === b.length && timingSafeEqual(a, b);
}
