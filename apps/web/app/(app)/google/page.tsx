import type { GoogleFeedDto } from '@resmart/contracts';

import { apiFetch } from '@/lib/api';
import { PageHeader } from '@/components/page-header';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';

import { GoogleFeedForm, GoogleRemoveButton } from './google-forms';

/**
 * Feed Google Hotel Prices (T2.2d). Il feed è pronto e verificabile; perché Google
 * lo usi servono un profilo Hotel Center e un Hotel List Feed con lo stesso ID.
 */
export default async function GooglePage() {
  const res = await apiFetch<GoogleFeedDto[]>('/google/feeds');
  const feeds = res.status === 200 ? res.data : [];

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Google Hotel Ads"
        description="Feed in pull: Google legge disponibilità e prezzi da questi URL e mostra il pulsante di prenotazione diretta. Il prezzo è lo stesso del preventivo interno, quindi non può divergere dal booking engine."
      />

      <GoogleFeedForm />

      <section className="flex flex-col gap-3">
        <h2 className="text-sm font-semibold uppercase tracking-wide text-muted-foreground">Feed attivi</h2>
        {feeds.length === 0 ? (
          <p className="text-sm text-muted-foreground">Nessun feed configurato.</p>
        ) : (
          <Card>
            <CardContent>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Hotel ID</TableHead>
                    <TableHead>Etichetta</TableHead>
                    <TableHead>Ultima lettura</TableHead>
                    <TableHead />
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {feeds.map((feed) => (
                    <TableRow key={feed.id}>
                      <TableCell className="font-mono text-xs">{feed.propertyId}</TableCell>
                      <TableCell>{feed.label}</TableCell>
                      <TableCell className="text-muted-foreground">
                        {feed.lastFetchedAt ? new Date(feed.lastFetchedAt).toLocaleString('it-IT') : 'mai'}
                      </TableCell>
                      <TableCell className="text-right">
                        <GoogleRemoveButton feedId={feed.id} />
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </CardContent>
          </Card>
        )}
      </section>

      <Card>
        <CardHeader>
          <CardTitle>Cosa serve perché Google lo usi</CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col gap-2 text-sm text-muted-foreground">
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
        </CardContent>
      </Card>
    </div>
  );
}
