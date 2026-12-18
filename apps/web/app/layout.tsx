import type { Metadata } from 'next';

import './globals.css';

import { Toaster } from '@/components/ui/sonner';
import { TooltipProvider } from '@/components/ui/tooltip';
import { getTheme } from '@/lib/theme';

export const metadata: Metadata = {
  title: 'RESMART PMS',
  description: 'Property management per hotel indipendenti'
};

export default async function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  const theme = await getTheme();

  return (
    <html lang="it" className={theme === 'dark' ? 'dark' : undefined} suppressHydrationWarning>
      <body className="min-h-screen antialiased">
        <TooltipProvider>
          {children}
          <Toaster theme={theme} />
        </TooltipProvider>
      </body>
    </html>
  );
}
