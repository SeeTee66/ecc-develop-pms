/**
 * MFA TOTP end-to-end (FR-25-02, NFR-02): enrol from /security, then log in again
 * and prove the password alone no longer opens a session — the 6-digit code from
 * the authenticator does.
 */
import { createHmac } from 'node:crypto';

import { expect, test } from '@playwright/test';

import { login, seedTenant } from './fixtures';

const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

function base32Decode(input: string): Buffer {
  let bits = 0;
  let value = 0;
  const out: number[] = [];
  for (const char of input.replace(/=+$/, '').toUpperCase()) {
    const idx = ALPHABET.indexOf(char);
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}

/** Same algorithm as the server (RFC 6238, SHA-1, 6 digits, 30 s). */
function totp(secret: string): string {
  const counter = Math.floor(Date.now() / 1000 / 30);
  const buf = Buffer.alloc(8);
  buf.writeUInt32BE(Math.floor(counter / 2 ** 32), 0);
  buf.writeUInt32BE(counter >>> 0, 4);
  const digest = createHmac('sha1', base32Decode(secret)).update(buf).digest();
  const offset = digest[digest.length - 1]! & 0x0f;
  const binary = ((digest[offset]! & 0x7f) << 24) | ((digest[offset + 1]! & 0xff) << 16) | ((digest[offset + 2]! & 0xff) << 8) | (digest[offset + 3]! & 0xff);
  return String(binary % 1_000_000).padStart(6, '0');
}

test('enrols TOTP and requires the code at the next login', async ({ page }) => {
  const tenant = await seedTenant();
  await login(page, tenant);

  await page.goto('/security');
  await page.getByRole('button', { name: 'Avvia configurazione' }).click();
  const secret = (await page.getByTestId('mfa-secret').textContent())!.trim();
  expect(secret.length).toBeGreaterThan(15);

  await page.getByTestId('mfa-setup-code').fill(totp(secret));
  await page.getByRole('button', { name: 'Attiva MFA' }).click();
  await expect(page.getByTestId('recovery-codes').locator('li')).toHaveCount(8);

  // New session: password alone stops at the second factor.
  await page.context().clearCookies();
  await page.goto('/');
  await page.getByLabel('Email').fill(tenant.email);
  await page.getByLabel('Password').fill(tenant.password);
  await page.getByRole('button', { name: 'Accedi' }).click();

  await expect(page.getByTestId('mfa-code')).toBeVisible();
  await page.getByTestId('mfa-code').fill('000000');
  await page.getByRole('button', { name: 'Verifica' }).click();
  await expect(page.getByText('Codice non valido.')).toBeVisible();

  await page.getByTestId('mfa-code').fill(totp(secret));
  await page.getByRole('button', { name: 'Verifica' }).click();
  await page.waitForURL('**/rooms');
});
