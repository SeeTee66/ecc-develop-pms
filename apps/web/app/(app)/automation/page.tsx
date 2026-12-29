import { apiFetch } from '@/lib/api';
import {
  createAutomationRule,
  retryAutomationRun,
  runAutomationDispatch,
  toggleAutomationPause,
  toggleAutomationRule
} from '@/app/actions';
import { FormAlert } from '@/components/form-alert';
import { PageHeader } from '@/components/page-header';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { nativeSelectClass } from '@/lib/ui';

interface RuleDto {
  id: string;
  name: string;
  eventType: string;
  triggerKind: 'event' | 'date_relative';
  anchor: 'arrival' | 'departure' | null;
  offsetDays: number | null;
  taskType: 'cleaning' | 'inspection' | 'maintenance';
  title: string;
  enabled: boolean;
  maxRunsPerDay: number | null;
  version: number;
}

interface RunDto {
  id: string;
  ruleName: string;
  eventType: string;
  status: 'executed' | 'skipped' | 'failed' | 'dead';
  detail: string | null;
  attempts: number;
  nextAttemptAt: string | null;
  lastError: string | null;
  createdAt: string;
}

interface SettingsDto {
  paused: boolean;
}

const EVENT_LABEL: Record<string, string> = {
  'reservation.created': 'Prenotazione creata',
  'reservation.confirmed': 'Prenotazione confermata',
  'reservation.cancelled': 'Prenotazione annullata',
  'stay.in_house': 'Check-in',
  'stay.finished': 'Check-out',
  'automation.date_due': 'Data relativa'
};

/** Human label for a rule trigger: the outbox event or the relative date (FR-23-03). */
function triggerLabel(rule: RuleDto): string {
  if (rule.triggerKind !== 'date_relative' || !rule.anchor || rule.offsetDays === null) {
    return EVENT_LABEL[rule.eventType] ?? rule.eventType;
  }
  const anchor = rule.anchor === 'arrival' ? "dell'arrivo" : 'della partenza';
  if (rule.offsetDays === 0) return `Il giorno ${rule.anchor === 'arrival' ? "dell'arrivo" : 'della partenza'}`;
  const days = Math.abs(rule.offsetDays);
  const unit = days === 1 ? 'giorno' : 'giorni';
  return rule.offsetDays < 0 ? `${days} ${unit} prima ${anchor}` : `${days} ${unit} dopo ${anchor}`;
}

const TASK_LABEL: Record<string, string> = {
  cleaning: 'Pulizia',
  inspection: 'Ispezione',
  maintenance: 'Manutenzione'
};

const STATUS_LABEL: Record<string, string> = {
  executed: 'Eseguita',
  skipped: 'Saltata',
  failed: 'Fallita (riprova)',
  dead: 'In coda errori'
};

const STATUS_BADGE: Record<RunDto['status'], 'default' | 'secondary' | 'destructive'> = {
  executed: 'default',
  skipped: 'secondary',
  failed: 'destructive',
  dead: 'destructive'
};

function retryLabel(run: RunDto): string {
  if (run.status === 'dead') return `Tentativi esauriti (${run.attempts}): ${run.lastError ?? 'errore'}`;
  return run.nextAttemptAt ? `Riprova automatica dopo ${new Date(run.nextAttemptAt).toLocaleString('it-IT')}` : (run.lastError ?? '');
}

export default async function AutomationPage({
  searchParams
}: {
  searchParams: Promise<{ error?: string }>;
}) {
  const sp = await searchParams;
  const [rules, runs, settings] = await Promise.all([
    apiFetch<RuleDto[]>('/automation/rules'),
    apiFetch<RunDto[]>('/automation/runs'),
    apiFetch<SettingsDto>('/automation/settings')
  ]);

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Automazioni"
        description="Regole deterministiche su eventi e date relative del soggiorno. Le azioni consentite sono solo attività operative: nessun pagamento, messaggio o cambio prezzo. Una stessa causa produce un solo effetto per regola; se le date del soggiorno cambiano, le esecuzioni non ancora valide vengono annullate. Il worker elabora da solo gli eventi in attesa e le date relative a ogni giro (60 secondi); «Elabora eventi» forza subito il giro degli eventi."
      />

      {sp.error ? (
        <FormAlert>Operazione non riuscita: nome duplicato, dati non validi o automazioni in pausa.</FormAlert>
      ) : null}

      <div className="flex flex-wrap items-center gap-3">
        <form action={toggleAutomationPause}>
          <input type="hidden" name="paused" value={settings.data.paused ? 'false' : 'true'} />
          <Button
            type="submit"
            variant={settings.data.paused ? 'outline' : 'secondary'}
            className={settings.data.paused ? 'border-warning/40 bg-warning/10 text-warning' : undefined}
          >
            {settings.data.paused ? 'Automazioni in pausa — riprendi' : 'Pausa automazioni'}
          </Button>
        </form>
        <form action={runAutomationDispatch}>
          <Button type="submit">Elabora eventi</Button>
        </form>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Nuova regola</CardTitle>
        </CardHeader>
        <CardContent>
          <form action={createAutomationRule} className="grid gap-3 sm:grid-cols-4">
            <div className="flex flex-col gap-2">
              <Label htmlFor="automation-name">Nome</Label>
              <Input id="automation-name" name="name" required />
            </div>
            <div className="flex flex-col gap-2">
              <Label htmlFor="automation-trigger">Trigger</Label>
              <select id="automation-trigger" name="triggerKind" defaultValue="event" className={nativeSelectClass}>
                <option value="event">Evento</option>
                <option value="date_relative">Data relativa</option>
              </select>
            </div>
            <div className="flex flex-col gap-2">
              <Label htmlFor="automation-event">Evento</Label>
              <select id="automation-event" name="eventType" required className={nativeSelectClass}>
                {Object.entries(EVENT_LABEL)
                  .filter(([value]) => value !== 'automation.date_due')
                  .map(([value, label]) => (
                    <option key={value} value={value}>
                      {label}
                    </option>
                  ))}
              </select>
            </div>
            <div className="flex flex-col gap-2">
              <Label htmlFor="automation-anchor">Data di riferimento</Label>
              <select id="automation-anchor" name="anchor" defaultValue="arrival" className={nativeSelectClass}>
                <option value="arrival">Arrivo</option>
                <option value="departure">Partenza</option>
              </select>
            </div>
            <div className="flex flex-col gap-2">
              <Label htmlFor="automation-offset">Giorni di scarto (prima se negativo)</Label>
              <Input id="automation-offset" name="offsetDays" type="number" min={-30} max={30} step={1} defaultValue={-1} />
            </div>
            <div className="flex flex-col gap-2">
              <Label htmlFor="automation-task">Attività</Label>
              <select id="automation-task" name="taskType" required className={nativeSelectClass}>
                {Object.entries(TASK_LABEL).map(([value, label]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
              </select>
            </div>
            <div className="flex flex-col gap-2">
              <Label htmlFor="automation-title">Titolo attività</Label>
              <Input id="automation-title" name="title" required />
            </div>
            <div className="flex flex-col gap-2">
              <Label htmlFor="automation-budget">Budget giornaliero (azioni, vuoto = illimitato)</Label>
              <Input id="automation-budget" name="maxRunsPerDay" type="number" min={1} max={1000} step={1} placeholder="nessun limite" />
            </div>
            <Button type="submit" className="justify-self-start sm:col-span-1">
              Crea regola
            </Button>
          </form>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Regole</CardTitle>
        </CardHeader>
        <CardContent>
          {rules.data.length === 0 ? (
            <p className="text-sm text-muted-foreground">Nessuna regola configurata.</p>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Nome</TableHead>
                  <TableHead>Trigger</TableHead>
                  <TableHead>Attività</TableHead>
                  <TableHead>Budget</TableHead>
                  <TableHead>Stato</TableHead>
                  <TableHead>Azione</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rules.data.map((rule) => (
                  <TableRow key={rule.id} data-testid="automation-rule">
                    <TableCell>{rule.name}</TableCell>
                    <TableCell>{triggerLabel(rule)}</TableCell>
                    <TableCell>{rule.title}</TableCell>
                    <TableCell>{rule.maxRunsPerDay !== null ? `${rule.maxRunsPerDay}/giorno` : 'nessun limite'}</TableCell>
                    <TableCell>
                      <Badge variant={rule.enabled ? 'default' : 'outline'}>
                        {rule.enabled ? 'Attiva' : 'Disattivata'}
                      </Badge>
                    </TableCell>
                    <TableCell>
                      <form action={toggleAutomationRule}>
                        <input type="hidden" name="id" value={rule.id} />
                        <input type="hidden" name="enabled" value={rule.enabled ? 'false' : 'true'} />
                        <Button type="submit" variant="outline" size="sm">
                          {rule.enabled ? 'Disattiva' : 'Attiva'}
                        </Button>
                      </form>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Registro esecuzioni</CardTitle>
        </CardHeader>
        <CardContent>
          {runs.data.length === 0 ? (
            <p className="text-sm text-muted-foreground">Nessuna esecuzione registrata.</p>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Regola</TableHead>
                  <TableHead>Evento</TableHead>
                  <TableHead>Esito</TableHead>
                  <TableHead>Tentativi</TableHead>
                  <TableHead>Dettaglio</TableHead>
                  <TableHead>Azione</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {runs.data.map((run) => (
                  <TableRow key={run.id} data-testid="automation-run">
                    <TableCell>{run.ruleName}</TableCell>
                    <TableCell>{EVENT_LABEL[run.eventType] ?? run.eventType}</TableCell>
                    <TableCell>
                      <Badge variant={STATUS_BADGE[run.status]}>{STATUS_LABEL[run.status]}</Badge>
                    </TableCell>
                    <TableCell>{run.attempts}</TableCell>
                    <TableCell className="text-xs text-muted-foreground">
                      <span>{run.detail ?? '—'}</span>
                      {run.status === 'failed' || run.status === 'dead' ? (
                        <span className="block text-destructive">{retryLabel(run)}</span>
                      ) : null}
                    </TableCell>
                    <TableCell>
                      {run.status === 'failed' || run.status === 'dead' ? (
                        <form action={retryAutomationRun}>
                          <input type="hidden" name="id" value={run.id} />
                          <Button type="submit" variant="outline" size="sm">
                            Riprova
                          </Button>
                        </form>
                      ) : (
                        <span className="text-muted-foreground">—</span>
                      )}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
