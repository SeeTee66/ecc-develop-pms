'use client';

import { useRouter } from 'next/navigation';
import { Moon, Sun } from 'lucide-react';

import { Button } from '@/components/ui/button';
import { THEME_COOKIE } from '@/lib/theme-cookie';

/**
 * Flips the `.dark` class on <html> and persists the choice in a cookie, then
 * refreshes so the server-rendered HTML and the Toaster pick the same theme.
 * No inline script: the nonce-based CSP stays intact (X.7, UX-06).
 */
export function ThemeToggle() {
  const router = useRouter();

  function toggle() {
    const root = document.documentElement;
    const dark = !root.classList.contains('dark');
    root.classList.toggle('dark', dark);
    document.cookie = `${THEME_COOKIE}=${dark ? 'dark' : 'light'}; path=/; max-age=31536000; samesite=lax`;
    router.refresh();
  }

  return (
    <Button type="button" variant="ghost" size="icon" onClick={toggle} aria-label="Cambia tema chiaro o scuro">
      <Sun aria-hidden="true" className="hidden size-4 dark:block" />
      <Moon aria-hidden="true" className="block size-4 dark:hidden" />
    </Button>
  );
}
