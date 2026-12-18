'use client';

import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';

/** Route error boundary for the operator area (UX-05): the failed screen never
 *  pretends to be a success. */
export default function AppError({ reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <div className="flex flex-col gap-4">
      <Alert variant="destructive">
        <AlertTitle>Qualcosa è andato storto</AlertTitle>
        <AlertDescription>
          La pagina non è stata caricata. I dati non mostrati non devono essere considerati confermati: riprova.
        </AlertDescription>
      </Alert>
      <div>
        <Button type="button" variant="outline" onClick={() => reset()}>
          Riprova
        </Button>
      </div>
    </div>
  );
}
