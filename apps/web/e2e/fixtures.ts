/**
 * E2E bootstrap helpers.
 *
 * Each run creates its OWN tenant through the public API (synthetic data only),
 * then logs in through the real UI form. Nothing is shared with other runs and
 * no credential is ever a real one.
 */
import type { Page } from '@playwright/test';

export interface SeededTenant {
  email: string;
  password: string;
  name: string;
  slug: string; // public booking URL segment
}

export const API_URL = process.env.E2E_API_URL ?? 'http://127.0.0.1:4400';

/** Create a fresh tenant + admin user; returns the credentials for the UI login. */
export async function seedTenant(): Promise<SeededTenant> {
  const suffix = `${Date.now()}-${Math.floor(Math.random() * 1e6)}`;
  const tenant = {
    name: `Hotel E2E ${suffix}`,
    email: `admin-${suffix}@e2e.test`,
    password: `e2e-${suffix}-pw`
  };

  const res = await fetch(`${API_URL}/tenants`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      name: tenant.name,
      timezone: 'Europe/Rome',
      adminEmail: tenant.email,
      adminPassword: tenant.password,
      adminName: 'Admin E2E'
    })
  });

  if (res.status !== 201) {
    throw new Error(`tenant bootstrap failed: ${res.status} ${await res.text()}`);
  }
  const created = (await res.json()) as { slug: string };

  return { email: tenant.email, password: tenant.password, name: tenant.name, slug: created.slug };
}

/** Log in through the real form; lands on /rooms. */
export async function login(page: Page, tenant: SeededTenant): Promise<void> {
  await page.goto('/');
  await page.getByLabel('Email').fill(tenant.email);
  await page.getByLabel('Password').fill(tenant.password);
  await page.getByRole('button', { name: 'Accedi' }).click();
  await page.waitForURL('**/rooms');
}

/** ISO date `offsetDays` from today (UTC), matching the API's date semantics. */
export function isoDate(offsetDays: number): string {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() + offsetDays);
  return d.toISOString().slice(0, 10);
}
