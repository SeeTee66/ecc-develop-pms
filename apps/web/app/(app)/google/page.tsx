import type { GoogleFeedDto } from '@resmart/contracts';

import { apiFetch } from '@/lib/api';

import { GoogleFeedForm, GoogleRemoveButton } from './google-forms';

/**
 * Feed Google Hotel Prices (T2.2d). Il feed è pronto e verificabile; perché Google
 * lo usi servono un profilo Hotel Center e un Hotel List Feed con lo stesso ID.
 */
export default async function GooglePage() {
  const res = await apiFetch<GoogleFeedDto[]>('/google/feeds');
  const feeds = res.status === 200 ? res.data : [];

  return (
    <div className="space-y-6">
      <header className="space-y-2">
        <h1 className="text-2xl font-semibold">Google Hotel Ads</h1>
        <p className="max-w-3xl text-sm text-muted-foreground">
          Feed in <strong>pull</strong>: Google legge disponibilità e prezzi da questi URL e mostra il pulsante di prenotazione
          diretta. Il prezzo è lo stesso del preventivo interno, quindi non può divergere dal booking engine.
        </p>
      </header>

      <GoogleFeedForm />

      <section className="space-y-3">
        <h2 className="text-sm font-semibold uppercase tracking-wide text-muted-foreground">Feed attivi</h2>
        {feeds.length === 0 ? (
          <p className="text-sm text-muted-foreground">Nessun feed configurato.</p>
        ) : (
          <table className="w-full border-collapse text-sm">
            <thead>
              <tr className="border-b border-border text-left text-xs uppercase tracking-wide text-muted-foreground">
                <th className="py-2">Hotel ID</th>
                <th className="py-2">Etichetta</th>
                <th className="py-2">Ultima lettura</th>
                <th className="py-2" />
              </tr>
            </thead>
            <tbody>
              {feeds.map((feed) => (
                <tr key={feed.id} className="border-b border-border/60">
                  <td className="py-2 font-mono text-xs">{feed.propertyId}</td>
                  <td className="py-2">{feed.label}</td>
                  <td className="py-2 text-muted-foreground">
                    {feed.lastFetchedAt ? new Date(feed.lastFetchedAt).toLocaleString('it-IT') : 'mai'}
                  </td>
                  <td className="py-2 text-right">
                    <GoogleRemoveButton feedId={feed.id} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>

      <section className="space-y-2 rounded-xl border border-border bg-card p-4 text-sm text-muted-foreground">
        <h2 className="text-sm font-semibold uppercase tracking-wide text-muted-foreground">Cosa serve perché Google lo usi</h2>
        <ol className="list-decimal space-y-1 pl-5">
          <li>Un profilo <strong>Hotel Center</strong> con l’Hotel ID della struttura.</li>
          <li>Un <strong>Hotel List Feed</strong> inviato a Google con lo stesso ID: nome, indirizzo, coordinate.</li>
          <li>I due link generati qui, registrati come feed di prezzi (pull) nel Centro per i partner.</li>
          <li>Verifica nel report di Google: senza Hotel List Feed il feed risponde ma non viene mostrato.</li>
        </ol>
        <p>
          Il prezzo pubblicato include supplementi e sconti del preventivo e ignora le imposte: <strong>Tax</strong> e{' '}
          <strong>OtherFees</strong> sono inviati a zero. Se in futuro servono imposte esplicite, va deciso prima (DEC-06/B.6).
        </p>
      </section>
    </div>
  );
}
