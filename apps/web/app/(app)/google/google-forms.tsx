'use client';

import { useActionState } from 'react';

import { createGoogleFeed, removeGoogleFeed, type GoogleFeedState } from '@/app/actions';

const initial: GoogleFeedState = {};

export function GoogleFeedForm() {
  const [state, action, pending] = useActionState(createGoogleFeed, initial);
  return (
    <div className="space-y-3 rounded-xl border border-stone-200 bg-white p-4">
      <h2 className="text-sm font-semibold uppercase tracking-wide text-stone-500">Nuovo feed</h2>
      <p className="text-sm text-stone-600">
        Serve l’<strong>Hotel ID</strong> assegnato da Google in Hotel Center. Il link contiene un token: trattalo come una
        password.
      </p>
      <form action={action} className="flex flex-wrap items-end gap-3">
        <label className="text-sm">
          <span className="mb-1 block text-stone-600">Hotel ID</span>
          <input name="propertyId" required placeholder="1234567890" className="rounded-lg border border-stone-300 px-3 py-2 font-mono" />
        </label>
        <label className="text-sm">
          <span className="mb-1 block text-stone-600">Etichetta</span>
          <input name="label" required defaultValue="Google Hotel Ads" className="rounded-lg border border-stone-300 px-3 py-2" />
        </label>
        <button type="submit" disabled={pending} className="rounded-lg bg-stone-900 px-4 py-2 text-white hover:bg-stone-700 disabled:opacity-50">
          {pending ? 'Creazione…' : 'Crea feed'}
        </button>
      </form>
      {state.error ? <p role="alert" className="text-sm text-red-700">{state.error}</p> : null}
      {state.pricesPath ? (
        <div className="space-y-1 rounded-lg bg-emerald-50 px-3 py-2 text-sm text-emerald-900">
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
      <button type="submit" disabled={pending} className="rounded border border-red-200 px-2 py-1 text-xs text-red-700 hover:bg-red-50">
        {pending ? 'Elimino…' : 'Elimina'}
      </button>
      {state.error ? <span className="ml-2 text-xs text-red-700">{state.error}</span> : null}
    </form>
  );
}
