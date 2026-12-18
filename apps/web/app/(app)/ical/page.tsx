import type { IcalFeedDto, RoomDto } from '@resmart/contracts';

import { apiFetch } from '@/lib/api';
import { PageHeader } from '@/components/page-header';
import { Card, CardContent } from '@/components/ui/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';

import { IcalExportForm, IcalImportForm, IcalRemoveButton, IcalSyncButton } from './ical-forms';

/**
 * Canali iCal (T2.2b): il pezzo di distribuzione che non richiede contratti.
 * Export = le notti nostre non vendibili; import = le notti occupate altrove.
 */
export default async function IcalPage() {
  const [feedsRes, roomsRes] = await Promise.all([apiFetch<IcalFeedDto[]>('/ical/feeds'), apiFetch<RoomDto[]>('/rooms')]);
  const feeds = feedsRes.status === 200 ? feedsRes.data : [];
  const rooms = (roomsRes.status === 200 ? roomsRes.data : []).map((room) => ({ id: room.id, name: room.name }));
  const imports = feeds.filter((feed) => feed.kind === 'import');
  const exports = feeds.filter((feed) => feed.kind === 'export');

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Canali iCal"
        description="Sincronizzazione disponibilità con canali che offrono un calendario iCal. Blocca le notti già vendute e importa quelle occupate altrove: niente doppie vendite. Non trasporta prezzi — per i prezzi serve il channel manager o il booking engine diretto."
      />

      {rooms.length === 0 ? (
        <p className="rounded-lg border border-warning/30 bg-warning/10 px-3 py-2 text-sm text-warning">
          Crea prima almeno una camera.
        </p>
      ) : (
        <>
          <IcalExportForm rooms={rooms} />
          <IcalImportForm rooms={rooms} />

          <section className="flex flex-col gap-3">
            <h2 className="text-sm font-semibold uppercase tracking-wide text-muted-foreground">Feed configurati</h2>
            {feeds.length === 0 ? (
              <p className="text-sm text-muted-foreground">
                Nessun feed: crea un link di export o aggiungi un calendario da importare.
              </p>
            ) : (
              <Card>
                <CardContent>
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>Tipo</TableHead>
                        <TableHead>Camera</TableHead>
                        <TableHead>Etichetta</TableHead>
                        <TableHead>Ultima sincronizzazione</TableHead>
                        <TableHead>Stato</TableHead>
                        <TableHead />
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {feeds.map((feed) => (
                        <TableRow key={feed.id}>
                          <TableCell>{feed.kind === 'export' ? 'Export' : 'Import'}</TableCell>
                          <TableCell>{feed.roomName ?? '—'}</TableCell>
                          <TableCell>{feed.label}</TableCell>
                          <TableCell className="text-muted-foreground">
                            {feed.lastSyncedAt ? new Date(feed.lastSyncedAt).toLocaleString('it-IT') : '—'}
                          </TableCell>
                          <TableCell>
                            {feed.lastStatus === 'ok' ? (
                              <span className="text-success">ok</span>
                            ) : feed.lastStatus === 'error' ? (
                              <span className="text-destructive" title={feed.lastError ?? ''}>errore</span>
                            ) : (
                              <span className="text-muted-foreground">mai</span>
                            )}
                          </TableCell>
                          <TableCell className="space-x-2 text-right">
                            {feed.kind === 'import' ? <IcalSyncButton feedId={feed.id} /> : null}
                            <IcalRemoveButton feedId={feed.id} />
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </CardContent>
              </Card>
            )}
            {imports.some((feed) => feed.lastError) ? (
              <ul className="space-y-1 text-xs text-destructive">
                {imports
                  .filter((feed) => feed.lastError)
                  .map((feed) => (
                    <li key={feed.id}>
                      {feed.label}: {feed.lastError}
                    </li>
                  ))}
              </ul>
            ) : null}
            <p className="text-xs text-muted-foreground">
              {exports.length} link di export attivi, {imports.length} calendari importati. Eliminando un feed di import i blocchi
              importati vengono rilasciati; eliminando un export il link smette di funzionare.
            </p>
          </section>
        </>
      )}
    </div>
  );
}
