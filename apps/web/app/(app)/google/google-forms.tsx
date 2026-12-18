'use client';

import { useActionState } from 'react';

import { createGoogleFeed, removeGoogleFeed, type GoogleFeedState } from '@/app/actions';
import { FormAlert } from '@/components/form-alert';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';

const initial: GoogleFeedState = {};

export function GoogleFeedForm() {
  const [state, action, pending] = useActionState(createGoogleFeed, initial);
  return (
    <Card>
      <CardHeader>
        <CardTitle>Nuovo feed</CardTitle>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        <p className="text-sm text-muted-foreground">
          Serve l’<strong>Hotel ID</strong> assegnato da Google in Hotel Center. Il link contiene un token: trattalo come una
          password.
        </p>
        <form action={action} className="flex flex-wrap items-end gap-3">
          <div className="flex flex-col gap-2 text-sm">
            <Label htmlFor="google-property-id">Hotel ID</Label>
            <Input id="google-property-id" name="propertyId" required placeholder="1234567890" className="font-mono" />
          </div>
          <div className="flex flex-col gap-2 text-sm">
            <Label htmlFor="google-label">Etichetta</Label>
            <Input id="google-label" name="label" required defaultValue="Google Hotel Ads" />
          </div>
          <Button type="submit" disabled={pending}>
            {pending ? 'Creazione…' : 'Crea feed'}
          </Button>
        </form>
        {state.error ? <FormAlert>{state.error}</FormAlert> : null}
        {state.pricesPath ? (
          <div className="flex flex-col gap-1 rounded-lg border border-success/30 bg-success/10 px-3 py-2 text-sm text-success">
            <p className="font-medium">Link creati (visibili solo ora):</p>
            <code data-testid="google-prices-path" className="block break-all font-mono text-xs">{state.pricesPath}</code>
            <code data-testid="google-metadata-path" className="block break-all font-mono text-xs">{state.metadataPath}</code>
          </div>
        ) : null}
      </CardContent>
    </Card>
  );
}

export function GoogleRemoveButton({ feedId }: { feedId: string }) {
  const [state, action, pending] = useActionState(removeGoogleFeed, initial);
  return (
    <form action={action} className="inline">
      <input type="hidden" name="feedId" value={feedId} />
      <Button type="submit" variant="destructive" size="xs" disabled={pending}>
        {pending ? 'Elimino…' : 'Elimina'}
      </Button>
      {state.error ? <span className="ml-2 text-xs text-destructive">{state.error}</span> : null}
    </form>
  );
}
