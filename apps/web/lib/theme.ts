import { cookies } from 'next/headers';

import { THEME_COOKIE, type Theme } from '@/lib/theme-cookie';

/**
 * Read on the server so the `.dark` class is already in the first HTML
 * response: no inline script, the nonce-based CSP in `proxy.ts` stays
 * untouched (X.7, NFR-04).
 */
export async function getTheme(): Promise<Theme> {
  const store = await cookies();
  return store.get(THEME_COOKIE)?.value === 'dark' ? 'dark' : 'light';
}

export { THEME_COOKIE, type Theme };
