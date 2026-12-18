import { assignTaskToMe, completeTask, createTask, createTicket, resolveTicket } from '@/app/actions';
import { apiFetch } from '@/lib/api';
import type { MaintenanceTicketDto, RoomDto, TaskDto } from '@resmart/contracts';

const TYPE_LABEL: Record<TaskDto['type'], string> = {
  cleaning: 'Pulizia',
  inspection: 'Ispezione',
  maintenance: 'Manutenzione'
};

const STATE_LABEL: Record<TaskDto['state'], string> = {
  pending: 'Da fare',
  in_progress: 'In corso',
  done: 'Completato'
};

export default async function HousekeepingPage({
  searchParams
}: {
  searchParams: Promise<{ state?: string; error?: string }>;
}) {
  const sp = await searchParams;
  const state = sp.state === 'pending' || sp.state === 'in_progress' || sp.state === 'done' ? sp.state : undefined;

  const [tasks, rooms, tickets] = await Promise.all([
    apiFetch<TaskDto[]>(`/tasks${state ? `?state=${state}` : ''}`),
    apiFetch<RoomDto[]>('/rooms'),
    apiFetch<MaintenanceTicketDto[]>('/maintenance')
  ]);

  const taskList = tasks.status === 200 ? tasks.data : [];
  const ticketList = tickets.status === 200 ? tickets.data.filter((t) => t.state !== 'resolved') : [];
  const roomList = rooms.status === 200 ? rooms.data : [];
  const roomName = new Map(roomList.map((r) => [r.id, r.name]));

  return (
    <div className="flex flex-col gap-6">
      <section className="flex flex-col gap-3">
        <h2 className="text-xl font-semibold">Housekeeping</h2>
        <p className="text-sm text-muted-foreground">
          Coda operativa: il check-out crea automaticamente la pulizia della camera; le attività manuali coprono
          ispezioni e manutenzione.
        </p>
        {sp.error ? (
          <p role="alert" className="rounded-lg bg-destructive/10 px-3 py-2 text-sm text-destructive">
            Operazione non riuscita: verifica camera e titolo dell’attività.
          </p>
        ) : null}

        <form method="get" className="flex items-end gap-3 rounded-xl border border-border bg-card p-4">
          <label className="flex flex-col gap-1 text-sm">
            Stato
            <select name="state" defaultValue={state ?? ''} className="rounded-lg border border-input px-3 py-2">
              <option value="">Tutti</option>
              <option value="pending">Da fare</option>
              <option value="in_progress">In corso</option>
              <option value="done">Completato</option>
            </select>
          </label>
          <button type="submit" className="rounded-lg border border-input px-4 py-2 hover:bg-muted">
            Filtra
          </button>
        </form>
      </section>

      <section className="rounded-xl border border-border bg-card p-4">
        <h3 className="mb-3 text-sm font-semibold uppercase tracking-wide text-muted-foreground">Nuova attività</h3>
        <form action={createTask} className="flex flex-wrap items-end gap-3">
          <label className="flex flex-col gap-1 text-sm">
            Camera
            <select name="roomId" required className="min-w-36 rounded-lg border border-input px-3 py-2">
              {roomList.map((room) => (
                <option key={room.id} value={room.id}>
                  {room.name}
                </option>
              ))}
            </select>
          </label>
          <label className="flex flex-col gap-1 text-sm">
            Tipo
            <select name="type" defaultValue="cleaning" className="rounded-lg border border-input px-3 py-2">
              <option value="cleaning">Pulizia</option>
              <option value="inspection">Ispezione</option>
              <option value="maintenance">Manutenzione</option>
            </select>
          </label>
          <label className="flex flex-col gap-1 text-sm">
            Titolo
            <input name="title" required placeholder="Pulizia camera" className="rounded-lg border border-input px-3 py-2" />
          </label>
          <label className="flex flex-col gap-1 text-sm">
            Note
            <input name="notes" placeholder="opzionale" className="rounded-lg border border-input px-3 py-2" />
          </label>
          <button type="submit" className="rounded-lg bg-primary px-4 py-2 text-primary-foreground hover:bg-primary/85">
            Crea
          </button>
        </form>
      </section>


      <section className="flex flex-col gap-3">
        <h3 className="text-sm font-semibold uppercase tracking-wide text-muted-foreground">Guasti e manutenzione</h3>
        <form action={createTicket} className="flex flex-wrap items-end gap-3 rounded-xl border border-border bg-card p-4">
          <label className="flex flex-col gap-1 text-sm">
            Camera
            <select name="roomId" defaultValue="" className="min-w-32 rounded-lg border border-input px-3 py-2">
              <option value="">Area comune</option>
              {roomList.map((room) => (
                <option key={room.id} value={room.id}>
                  {room.name}
                </option>
              ))}
            </select>
          </label>
          <label className="flex flex-col gap-1 text-sm">
            Priorità
            <select name="priority" defaultValue="2" className="rounded-lg border border-input px-3 py-2">
              <option value="1">Urgente</option>
              <option value="2">Normale</option>
              <option value="3">Bassa</option>
            </select>
          </label>
          <label className="flex flex-col gap-1 text-sm">
            Titolo
            <input name="title" required placeholder="Perdita condizionatore" className="rounded-lg border border-input px-3 py-2" />
          </label>
          <label className="flex flex-col gap-1 text-sm">
            Descrizione
            <input name="description" required placeholder="dettaglio del guasto" className="min-w-56 rounded-lg border border-input px-3 py-2" />
          </label>
          <button type="submit" className="rounded-lg bg-primary px-4 py-2 text-primary-foreground hover:bg-primary/85">
            Segnala
          </button>
        </form>

        <div className="overflow-x-auto rounded-xl border border-border bg-card">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-border text-muted-foreground">
              <tr>
                <th className="px-4 py-3 font-medium">Camera</th>
                <th className="px-4 py-3 font-medium">Guasto</th>
                <th className="px-4 py-3 font-medium">Priorità</th>
                <th className="px-4 py-3 font-medium">Stato</th>
                <th className="px-4 py-3 font-medium">Risoluzione</th>
              </tr>
            </thead>
            <tbody>
              {ticketList.length === 0 ? (
                <tr>
                  <td colSpan={5} className="px-4 py-6 text-center text-muted-foreground">
                    Nessun guasto aperto.
                  </td>
                </tr>
              ) : (
                ticketList.map((ticket) => (
                  <tr key={ticket.id} className="border-b border-border/60 last:border-0">
                    <td className="px-4 py-3 font-medium">
                      {ticket.roomId ? roomName.get(ticket.roomId) ?? ticket.roomId : 'Area comune'}
                    </td>
                    <td className="px-4 py-3">
                      {ticket.title}
                      <span className="block text-xs text-muted-foreground">{ticket.description}</span>
                    </td>
                    <td className="px-4 py-3">{ticket.priority === 1 ? 'Urgente' : ticket.priority === 2 ? 'Normale' : 'Bassa'}</td>
                    <td className="px-4 py-3">{ticket.state === 'open' ? 'Aperto' : 'In lavorazione'}</td>
                    <td className="px-4 py-3">
                      <form action={resolveTicket} className="flex items-center gap-2">
                        <input type="hidden" name="id" value={ticket.id} />
                        <input name="resolution" required placeholder="esito" className="w-32 rounded-lg border border-input px-2 py-1" />
                        <button type="submit" className="rounded-lg border border-input px-2 py-1 hover:bg-muted">
                          Risolvi
                        </button>
                      </form>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>

      <section className="overflow-x-auto rounded-xl border border-border bg-card">
        <table className="w-full text-left text-sm">
          <thead className="border-b border-border text-muted-foreground">
            <tr>
              <th className="px-4 py-3 font-medium">Camera</th>
              <th className="px-4 py-3 font-medium">Tipo</th>
              <th className="px-4 py-3 font-medium">Titolo</th>
              <th className="px-4 py-3 font-medium">Origine</th>
              <th className="px-4 py-3 font-medium">Assegnata</th>
              <th className="px-4 py-3 font-medium">Stato</th>
              <th className="px-4 py-3 font-medium">Azioni</th>
            </tr>
          </thead>
          <tbody>
            {taskList.length === 0 ? (
              <tr>
                <td colSpan={7} className="px-4 py-6 text-center text-muted-foreground">
                  Nessuna attività.
                </td>
              </tr>
            ) : (
              taskList.map((task) => (
                <tr key={task.id} className="border-b border-border/60 last:border-0">
                  <td className="px-4 py-3 font-medium">{roomName.get(task.roomId) ?? task.roomId}</td>
                  <td className="px-4 py-3">{TYPE_LABEL[task.type]}</td>
                  <td className="px-4 py-3">{task.title}</td>
                  <td className="px-4 py-3">{task.origin === 'checkout' ? 'Check-out' : 'Manuale'}</td>
                  <td className="px-4 py-3">{task.assignedTo ? 'sì' : '—'}</td>
                  <td className="px-4 py-3">{STATE_LABEL[task.state]}</td>
                  <td className="px-4 py-3">
                    {task.state === 'done' ? (
                      <span className="text-muted-foreground">Chiusa</span>
                    ) : (
                      <div className="flex flex-wrap items-center gap-2">
                        {!task.assignedTo ? (
                          <form action={assignTaskToMe}>
                            <input type="hidden" name="id" value={task.id} />
                            <button type="submit" className="rounded-lg border border-input px-2 py-1 hover:bg-muted">
                              Assegna a me
                            </button>
                          </form>
                        ) : null}
                        <form action={completeTask} className="flex items-center gap-2">
                          <input type="hidden" name="id" value={task.id} />
                          <input name="notes" placeholder="note" className="w-28 rounded-lg border border-input px-2 py-1" />
                          <button type="submit" className="rounded-lg bg-primary px-2 py-1 text-primary-foreground hover:bg-primary/85">
                            Completa
                          </button>
                        </form>
                      </div>
                    )}
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </section>
    </div>
  );
}
