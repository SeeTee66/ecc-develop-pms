'use client';

import { useActionState } from 'react';

import { createGoogleFeed, removeGoogleFeed, type GoogleFeedState } from '@/app/actions';

const initial: GoogleFeedState = {};

export function GoogleFeedForm() {
  const [state, action, pending] = useActionState(createGoogleFeed, initial);
  return (
    <div className="space-y-3 rounded-xl border border-border bg-card p-4">
      <h2 className="text-sm font-semibold uppercase tracking-wide text-muted-foreground">Nuovo feed</h2>
      <p className="text-sm text-muted-foreground">
        Serve l’<strong>Hotel ID</strong> assegnato da Google in Hotel Center. Il link contiene un token: trattalo come una
        password.
      </p>
      <form action={action} className="flex flex-wrap items-end gap-3">
        <label className="text-sm">
          <span className="mb-1 block text-muted-foreground">Hotel ID</span>
          <input name="propertyId" required placeholder="1234567890" className="rounded-lg border border-input px-3 py-2 font-mono" />
        </label>
        <label className="text-sm">
          <span className="mb-1 block text-muted-foreground">Etichetta</span>
          <input name="label" required defaultValue="Google Hotel Ads" className="rounded-lg border border-input px-3 py-2" />
        </label>
        <button type="submit" disabled={pending} className="rounded-lg bg-primary px-4 py-2 text-primary-foreground hover:bg-primary/85 disabled:opacity-50">
          {pending ? 'Creazione…' : 'Crea feed'}
        </button>
      </form>
      {state.error ? <p role="alert" className="text-sm text-destructive">{state.error}</p> : null}
      {state.pricesPath ? (
        <div className="space-y-1 rounded-lg bg-success/10 px-3 py-2 text-sm text-success">
          <p className="font-medium">Link creati (visibili solo ora):</p>
          <code data-testid="google-prices-path" className="block break-all font-mono text-xs">{state.pricesPath}</code>
          <code data-testid="google-metadata-path" className="block break-all font-mono text-xs">{state.metadataPath}</code>
        </div>
      ) : null}
    </div>
  );
}

export function GoogleRemoveButton({ feedId }: { feedId: string }) {
  const [state, action, pending] = useActionState(removeGoogleFeed, initial);
  return (
    <form action={action} className="inline">
      <input type="hidden" name="feedId" value={feedId} />
      <button type="submit" disabled={pending} className="rounded border border-destructive/30 px-2 py-1 text-xs text-destructive hover:bg-destructive/10">
        {pending ? 'Elimino…' : 'Elimina'}
      </button>
      {state.error ? <span className="ml-2 text-xs text-destructive">{state.error}</span> : null}
    </form>
  );
}
