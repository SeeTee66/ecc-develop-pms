import Link from 'next/link';

import { Button } from '@/components/ui/button';

export default function NotFound() {
  return (
    <div className="mx-auto flex min-h-screen max-w-md flex-col items-center justify-center gap-4 px-4 text-center">
      <h1 className="text-2xl font-semibold tracking-tight">Pagina non trovata</h1>
      <p className="text-sm text-muted-foreground">Il collegamento non corrisponde a una schermata attiva.</p>
      <Button asChild>
        <Link href="/rooms">Torna alle camere</Link>
      </Button>
    </div>
  );
}
