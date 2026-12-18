import { apiFetch } from "@/lib/api";
import { createGroupBlock, pickupGroupRoom, releaseGroupBlock } from "@/app/actions";

interface GroupBlockDto {
  id: string;
  name: string;
  companyName: string | null;
  contactName: string | null;
  checkIn: string;
  checkOut: string;
  cutoffDate: string;
  rate: { amount: number; currency: string } | null;
  status: "open" | "released";
  roomNights: number;
  pickup: { reservations: number; roomNights: number };
  rooms: { roomId: string; roomName: string; from: string; to: string }[];
  releaseReason: string | null;
}

interface RoomDto {
  id: string;
  name: string;
}

function money(amount: number, currency: string): string {
  return `${(amount / 100).toFixed(2)} ${currency}`;
}

export default async function GroupsPage({
  searchParams
}: {
  searchParams: Promise<{ error?: string }>;
}) {
  const sp = await searchParams;
  const [blocks, rooms] = await Promise.all([
    apiFetch<GroupBlockDto[]>("/groups"),
    apiFetch<RoomDto[]>("/rooms")
  ]);

  return (
    <div className="space-y-6">
      <header className="space-y-2">
        <h2 className="text-xl font-semibold">Gruppi e allotment</h2>
        <p className="text-sm text-muted-foreground">
          Un contratto di gruppo tiene bloccate le camere scelte. Il ritiro di una camera crea una prenotazione confermata
          alle condizioni del contratto e libera solo le notti non ritirate: nessuna notte viene contata due volte.
        </p>
        {sp.error ? (
          <p role="alert" className="rounded-lg bg-destructive/10 px-3 py-2 text-sm text-destructive">
            Operazione non riuscita: risorse già vendute, blocco sovrapposto o dati non validi.
          </p>
        ) : null}
      </header>

      <section className="rounded-xl border border-border bg-card p-4">
        <h3 className="mb-3 text-sm font-semibold uppercase tracking-wide text-muted-foreground">Nuovo contratto di gruppo</h3>
        <form action={createGroupBlock} className="grid gap-3 sm:grid-cols-3">
          <label className="flex flex-col gap-1 text-sm">
            Nome gruppo
            <input name="name" required className="rounded-lg border border-input px-3 py-2" />
          </label>
          <label className="flex flex-col gap-1 text-sm">
            Azienda
            <input name="companyName" className="rounded-lg border border-input px-3 py-2" />
          </label>
          <label className="flex flex-col gap-1 text-sm">
            Tariffa concordata (EUR/notte, facoltativa)
            <input name="rate" type="number" min="0" step="1" inputMode="numeric" className="rounded-lg border border-input px-3 py-2" />
          </label>
          <label className="flex flex-col gap-1 text-sm">
            Arrivo
            <input name="checkIn" type="date" required className="rounded-lg border border-input px-3 py-2" />
          </label>
          <label className="flex flex-col gap-1 text-sm">
            Partenza
            <input name="checkOut" type="date" required className="rounded-lg border border-input px-3 py-2" />
          </label>
          <label className="flex flex-col gap-1 text-sm">
            Cutoff (rilascio automatico delle notti non ritirate entro questa data)
            <input name="cutoffDate" type="date" className="rounded-lg border border-input px-3 py-2" />
          </label>
          <label className="flex flex-col gap-1 text-sm sm:col-span-3">
            Camere da bloccare
            <select name="roomIds" multiple required className="min-h-24 rounded-lg border border-input px-3 py-2">
              {rooms.data.map((room) => (
                <option key={room.id} value={room.id}>
                  {room.name}
                </option>
              ))}
            </select>
          </label>
          <button type="submit" className="justify-self-start rounded-lg bg-primary px-4 py-2 text-primary-foreground hover:bg-primary/85">
            Crea contratto
          </button>
        </form>
      </section>

      <section className="space-y-3">
        <h3 className="text-sm font-semibold uppercase tracking-wide text-muted-foreground">Contratti</h3>
        {blocks.status > 299 ? (
          <p className="text-sm text-destructive">Elenco non disponibile.</p>
        ) : blocks.data.length === 0 ? (
          <p className="text-sm text-muted-foreground">Nessun contratto di gruppo.</p>
        ) : (
          blocks.data.map((block) => (
            <article key={block.id} className="rounded-xl border border-border bg-card p-4" data-testid="group-block">
              <header className="flex flex-wrap items-baseline justify-between gap-2">
                <div>
                  <h4 className="font-semibold">{block.name}</h4>
                  <p className="text-sm text-muted-foreground">
                    {block.companyName ?? "—"} · {block.checkIn} → {block.checkOut} · cutoff {block.cutoffDate}
                    {block.rate ? ` · ${money(block.rate.amount, block.rate.currency)}/notte` : " · tariffe correnti"}
                  </p>
                </div>
                <span className="text-sm text-muted-foreground">
                  {block.status === "open" ? "Aperto" : "Rilasciato"} ·{" "}
                  <strong data-testid="group-room-nights">{block.roomNights}</strong> notti bloccate ·{" "}
                  <strong data-testid="group-pickup-nights">{block.pickup.roomNights}</strong> ritirate (
                  {block.pickup.reservations} prenotazioni)
                </span>
              </header>

              {block.rooms.length > 0 ? (
                <ul className="mt-3 divide-y divide-border">
                  {block.rooms.map((segment) => (
                    <li key={`${segment.roomId}-${segment.from}`} className="flex flex-wrap items-center gap-3 py-2 text-sm">
                      <span className="min-w-44 font-medium">{segment.roomName}</span>
                      <span className="text-muted-foreground">
                        {segment.from} → {segment.to}
                      </span>
                      {block.status === "open" ? (
                        <form action={pickupGroupRoom} className="flex flex-wrap items-center gap-2">
                          <input type="hidden" name="id" value={block.id} />
                          <input type="hidden" name="roomId" value={segment.roomId} />
                          <input type="hidden" name="from" value={segment.from} />
                          <input type="hidden" name="to" value={segment.to} />
                          <input
                            name="guestName"
                            required
                            placeholder="Ospite da assegnare"
                            className="rounded-lg border border-input px-2 py-1"
                          />
                          <input name="guestEmail" type="email" placeholder="Email (facoltativa)" className="rounded-lg border border-input px-2 py-1" />
                          <button type="submit" className="rounded-lg border border-input px-3 py-1 hover:bg-muted/50">
                            Ritira camera
                          </button>
                        </form>
                      ) : null}
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="mt-3 text-sm text-muted-foreground">Nessuna notte ancora bloccata.</p>
              )}

              {block.status === "open" && block.roomNights > 0 ? (
                <form action={releaseGroupBlock} className="mt-3">
                  <input type="hidden" name="id" value={block.id} />
                  <button type="submit" className="rounded-lg border border-destructive/30 px-3 py-1 text-sm text-destructive hover:bg-destructive/10">
                    Rilascia residuo
                  </button>
                </form>
              ) : null}
              {block.status === "released" ? (
                <p className="mt-3 text-sm text-muted-foreground">Rilasciato: {block.releaseReason ?? "—"}</p>
              ) : null}
            </article>
          ))
        )}
      </section>
    </div>
  );
}
