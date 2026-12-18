import type { IcalFeedDto, RoomDto } from '@resmart/contracts';

import { apiFetch } from '@/lib/api';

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
    <div className="space-y-6">
      <header className="space-y-2">
        <h1 className="text-2xl font-semibold">Canali iCal</h1>
        <p className="max-w-3xl text-sm text-muted-foreground">
          Sincronizzazione disponibilità con canali che offrono un calendario iCal. Blocca le notti già vendute e importa quelle
          occupate altrove: niente doppie vendite. <strong>Non trasporta prezzi</strong> — per i prezzi serve il channel manager o
          il booking engine diretto.
        </p>
      </header>

      {rooms.length === 0 ? (
        <p className="rounded-lg bg-warning/10 px-3 py-2 text-sm text-warning">Crea prima almeno una camera.</p>
      ) : (
        <>
          <IcalExportForm rooms={rooms} />
          <IcalImportForm rooms={rooms} />

          <section className="space-y-3">
            <h2 className="text-sm font-semibold uppercase tracking-wide text-muted-foreground">Feed configurati</h2>
            {feeds.length === 0 ? (
              <p className="text-sm text-muted-foreground">Nessun feed: crea un link di export o aggiungi un calendario da importare.</p>
            ) : (
              <table className="w-full border-collapse text-sm">
                <thead>
                  <tr className="border-b border-border text-left text-xs uppercase tracking-wide text-muted-foreground">
                    <th className="py-2">Tipo</th>
                    <th className="py-2">Camera</th>
                    <th className="py-2">Etichetta</th>
                    <th className="py-2">Ultima sincronizzazione</th>
                    <th className="py-2">Stato</th>
                    <th className="py-2" />
                  </tr>
                </thead>
                <tbody>
                  {feeds.map((feed) => (
                    <tr key={feed.id} className="border-b border-border/60 align-top">
                      <td className="py-2">{feed.kind === 'export' ? 'Export' : 'Import'}</td>
                      <td className="py-2">{feed.roomName ?? '—'}</td>
                      <td className="py-2">{feed.label}</td>
                      <td className="py-2 text-muted-foreground">
                        {feed.lastSyncedAt ? new Date(feed.lastSyncedAt).toLocaleString('it-IT') : '—'}
                      </td>
                      <td className="py-2">
                        {feed.lastStatus === 'ok' ? (
                          <span className="text-success">ok</span>
                        ) : feed.lastStatus === 'error' ? (
                          <span className="text-destructive" title={feed.lastError ?? ''}>errore</span>
                        ) : (
                          <span className="text-muted-foreground">mai</span>
                        )}
                      </td>
                      <td className="space-x-2 py-2 text-right">
                        {feed.kind === 'import' ? <IcalSyncButton feedId={feed.id} /> : null}
                        <IcalRemoveButton feedId={feed.id} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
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
