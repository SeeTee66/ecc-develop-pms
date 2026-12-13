import { describe, expect, it } from 'vitest';

import { base32Decode, base32Encode, generateRecoveryCodes, generateTotpSecret, otpauthUri, totpCode, verifyTotp } from '../../src/auth/totp';

describe('TOTP (RFC 6238)', () => {
  // RFC 6238 Appendix B uses ASCII "12345678901234567890" as the SHA-1 secret.
  const RFC_SECRET = base32Encode(Buffer.from('12345678901234567890'));

  it('matches the RFC 6238 SHA-1 vectors', () => {
    expect(totpCode(RFC_SECRET, 59_000)).toBe('287082');
    expect(totpCode(RFC_SECRET, 1_111_111_109_000)).toBe('081804');
    expect(totpCode(RFC_SECRET, 1_234_567_890_000)).toBe('005924');
  });

  it('accepts the current code and one period of drift, rejects the rest', () => {
    const now = 1_700_000_000_000;
    const code = totpCode(RFC_SECRET, now);
    expect(verifyTotp(RFC_SECRET, code, now)).toBe(true);
    expect(verifyTotp(RFC_SECRET, totpCode(RFC_SECRET, now - 30_000), now)).toBe(true);
    expect(verifyTotp(RFC_SECRET, totpCode(RFC_SECRET, now + 30_000), now)).toBe(true);
    expect(verifyTotp(RFC_SECRET, totpCode(RFC_SECRET, now - 90_000), now)).toBe(false);
    expect(verifyTotp(RFC_SECRET, '000000' === code ? '111111' : '000000', now)).toBe(false);
  });

  it('round-trips base32 and builds a scannable otpauth URI', () => {
    const secret = generateTotpSecret();
    expect(base32Encode(base32Decode(secret)).startsWith(secret.slice(0, 20))).toBe(true);
    const uri = otpauthUri(secret, 'admin@hotel.test');
    expect(uri).toContain('otpauth://totp/');
    expect(uri).toContain(`secret=${secret}`);
    expect(uri).toContain('digits=6');
  });

  it('generates distinct, human-typeable recovery codes', () => {
    const codes = generateRecoveryCodes(8);
    expect(new Set(codes).size).toBe(8);
    for (const code of codes) expect(code).toMatch(/^[A-F0-9]{10}$/);
  });

  it('rejects malformed codes instead of throwing', () => {
    expect(verifyTotp(RFC_SECRET, '12345')).toBe(false);
    expect(verifyTotp(RFC_SECRET, 'abcdef')).toBe(false);
  });
});
