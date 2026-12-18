import { assignTaskToMe, completeTask, createTask, createTicket, resolveTicket } from '@/app/actions';
import { FormAlert } from '@/components/form-alert';
import { PageHeader } from '@/components/page-header';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { apiFetch } from '@/lib/api';
import { nativeSelectClass } from '@/lib/ui';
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
      <PageHeader
        title="Housekeeping"
        description="Coda operativa: il check-out crea automaticamente la pulizia della camera; le attività manuali coprono ispezioni e manutenzione."
      />

      {sp.error ? (
        <FormAlert>Operazione non riuscita: verifica camera e titolo dell’attività.</FormAlert>
      ) : null}

      <Card>
        <CardContent>
          <form method="get" className="flex flex-wrap items-end gap-3">
            <div className="flex flex-col gap-2">
              <Label htmlFor="housekeeping-state">Stato</Label>
              <select
                id="housekeeping-state"
                name="state"
                defaultValue={state ?? ''}
                className={`${nativeSelectClass} w-44`}
              >
                <option value="">Tutti</option>
                <option value="pending">Da fare</option>
                <option value="in_progress">In corso</option>
                <option value="done">Completato</option>
              </select>
            </div>
            <Button type="submit" variant="outline">
              Filtra
            </Button>
          </form>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Nuova attività</CardTitle>
        </CardHeader>
        <CardContent>
          <form action={createTask} className="flex flex-wrap items-end gap-3">
            <div className="flex flex-col gap-2">
              <Label htmlFor="task-room">Camera</Label>
              <select id="task-room" name="roomId" required className={`${nativeSelectClass} min-w-36`}>
                {roomList.map((room) => (
                  <option key={room.id} value={room.id}>
                    {room.name}
                  </option>
                ))}
              </select>
            </div>
            <div className="flex flex-col gap-2">
              <Label htmlFor="task-type">Tipo</Label>
              <select id="task-type" name="type" defaultValue="cleaning" className={`${nativeSelectClass} w-40`}>
                <option value="cleaning">Pulizia</option>
                <option value="inspection">Ispezione</option>
                <option value="maintenance">Manutenzione</option>
              </select>
            </div>
            <div className="flex min-w-44 flex-col gap-2">
              <Label htmlFor="task-title">Titolo</Label>
              <Input id="task-title" name="title" required placeholder="Pulizia camera" />
            </div>
            <div className="flex min-w-44 flex-col gap-2">
              <Label htmlFor="task-notes">Note</Label>
              <Input id="task-notes" name="notes" placeholder="opzionale" />
            </div>
            <Button type="submit">Crea</Button>
          </form>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Guasti e manutenzione</CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          <form action={createTicket} className="flex flex-wrap items-end gap-3">
            <div className="flex flex-col gap-2">
              <Label htmlFor="ticket-room">Camera</Label>
              <select id="ticket-room" name="roomId" defaultValue="" className={`${nativeSelectClass} min-w-32`}>
                <option value="">Area comune</option>
                {roomList.map((room) => (
                  <option key={room.id} value={room.id}>
                    {room.name}
                  </option>
                ))}
              </select>
            </div>
            <div className="flex flex-col gap-2">
              <Label htmlFor="ticket-priority">Priorità</Label>
              <select
                id="ticket-priority"
                name="priority"
                defaultValue="2"
                className={`${nativeSelectClass} w-36`}
              >
                <option value="1">Urgente</option>
                <option value="2">Normale</option>
                <option value="3">Bassa</option>
              </select>
            </div>
            <div className="flex min-w-44 flex-col gap-2">
              <Label htmlFor="ticket-title">Titolo</Label>
              <Input id="ticket-title" name="title" required placeholder="Perdita condizionatore" />
            </div>
            <div className="flex min-w-56 flex-col gap-2">
              <Label htmlFor="ticket-description">Descrizione</Label>
              <Input id="ticket-description" name="description" required placeholder="dettaglio del guasto" />
            </div>
            <Button type="submit">Segnala</Button>
          </form>

          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Camera</TableHead>
                <TableHead>Guasto</TableHead>
                <TableHead>Priorità</TableHead>
                <TableHead>Stato</TableHead>
                <TableHead>Risoluzione</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {ticketList.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={5} className="h-20 text-center text-muted-foreground">
                    Nessun guasto aperto.
                  </TableCell>
                </TableRow>
              ) : (
                ticketList.map((ticket) => (
                  <TableRow key={ticket.id}>
                    <TableCell className="font-medium">
                      {ticket.roomId ? roomName.get(ticket.roomId) ?? ticket.roomId : 'Area comune'}
                    </TableCell>
                    <TableCell>
                      {ticket.title}
                      <span className="block text-xs text-muted-foreground">{ticket.description}</span>
                    </TableCell>
                    <TableCell>
                      {ticket.priority === 1 ? 'Urgente' : ticket.priority === 2 ? 'Normale' : 'Bassa'}
                    </TableCell>
                    <TableCell>{ticket.state === 'open' ? 'Aperto' : 'In lavorazione'}</TableCell>
                    <TableCell>
                      <form action={resolveTicket} className="flex items-center gap-2">
                        <input type="hidden" name="id" value={ticket.id} />
                        <Input name="resolution" required placeholder="esito" className="w-32" />
                        <Button type="submit" variant="outline" size="sm">
                          Risolvi
                        </Button>
                      </form>
                    </TableCell>
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      <Card>
        <CardContent>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Camera</TableHead>
                <TableHead>Tipo</TableHead>
                <TableHead>Titolo</TableHead>
                <TableHead>Origine</TableHead>
                <TableHead>Assegnata</TableHead>
                <TableHead>Stato</TableHead>
                <TableHead>Azioni</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {taskList.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={7} className="h-20 text-center text-muted-foreground">
                    Nessuna attività.
                  </TableCell>
                </TableRow>
              ) : (
                taskList.map((task) => (
                  <TableRow key={task.id}>
                    <TableCell className="font-medium">{roomName.get(task.roomId) ?? task.roomId}</TableCell>
                    <TableCell>{TYPE_LABEL[task.type]}</TableCell>
                    <TableCell>{task.title}</TableCell>
                    <TableCell>{task.origin === 'checkout' ? 'Check-out' : 'Manuale'}</TableCell>
                    <TableCell>{task.assignedTo ? 'sì' : '—'}</TableCell>
                    <TableCell>{STATE_LABEL[task.state]}</TableCell>
                    <TableCell>
                      {task.state === 'done' ? (
                        <span className="text-muted-foreground">Chiusa</span>
                      ) : (
                        <div className="flex flex-wrap items-center gap-2">
                          {!task.assignedTo ? (
                            <form action={assignTaskToMe}>
                              <input type="hidden" name="id" value={task.id} />
                              <Button type="submit" variant="outline" size="sm">
                                Assegna a me
                              </Button>
                            </form>
                          ) : null}
                          <form action={completeTask} className="flex items-center gap-2">
                            <input type="hidden" name="id" value={task.id} />
                            <Input name="notes" placeholder="note" className="w-28" />
                            <Button type="submit" size="sm">
                              Completa
                            </Button>
                          </form>
                        </div>
                      )}
                    </TableCell>
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
        </CardContent>
      </Card>
    </div>
  );
}
