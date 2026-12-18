import { apiFetch } from "@/lib/api";
import { createAutomationRule, runAutomationDispatch, toggleAutomationPause, toggleAutomationRule } from "@/app/actions";

interface RuleDto {
  id: string;
  name: string;
  eventType: string;
  taskType: "cleaning" | "inspection" | "maintenance";
  title: string;
  enabled: boolean;
  version: number;
}

interface RunDto {
  id: string;
  ruleName: string;
  eventType: string;
  status: "executed" | "skipped" | "failed";
  detail: string | null;
  createdAt: string;
}

interface SettingsDto {
  paused: boolean;
}

const EVENT_LABEL: Record<string, string> = {
  "reservation.created": "Prenotazione creata",
  "reservation.confirmed": "Prenotazione confermata",
  "reservation.cancelled": "Prenotazione annullata",
  "stay.in_house": "Check-in",
  "stay.finished": "Check-out"
};

const TASK_LABEL: Record<string, string> = {
  cleaning: "Pulizia",
  inspection: "Ispezione",
  maintenance: "Manutenzione"
};

const STATUS_LABEL: Record<string, string> = {
  executed: "Eseguita",
  skipped: "Saltata",
  failed: "Fallita"
};

export default async function AutomationPage({
  searchParams
}: {
  searchParams: Promise<{ error?: string }>;
}) {
  const sp = await searchParams;
  const [rules, runs, settings] = await Promise.all([
    apiFetch<RuleDto[]>("/automation/rules"),
    apiFetch<RunDto[]>("/automation/runs"),
    apiFetch<SettingsDto>("/automation/settings")
  ]);

  return (
    <div className="space-y-6">
      <header className="space-y-2">
        <h2 className="text-xl font-semibold">Automazioni</h2>
        <p className="text-sm text-muted-foreground">
          Regole deterministiche sugli eventi del gestionale. Le azioni consentite sono solo attività operative: nessun
          pagamento, messaggio o cambio prezzo. Una stessa causa produce un solo effetto per regola.
        </p>
        {sp.error ? (
          <p role="alert" className="rounded-lg bg-destructive/10 px-3 py-2 text-sm text-destructive">
            Operazione non riuscita: nome duplicato, dati non validi o automazioni in pausa.
          </p>
        ) : null}
        <div className="flex flex-wrap items-center gap-3">
          <form action={toggleAutomationPause}>
            <input type="hidden" name="paused" value={settings.data.paused ? "false" : "true"} />
            <button type="submit" className={`rounded-lg border px-4 py-2 text-sm ${settings.data.paused ? "border-warning/40 bg-warning/10 text-warning" : "border-input hover:bg-muted/50"}`}>
              {settings.data.paused ? "Automazioni in pausa — riprendi" : "Pausa automazioni"}
            </button>
          </form>
          <form action={runAutomationDispatch}>
            <button type="submit" className="rounded-lg bg-primary px-4 py-2 text-sm text-primary-foreground hover:bg-primary/85">
              Elabora eventi
            </button>
          </form>
        </div>
      </header>

      <section className="rounded-xl border border-border bg-card p-4">
        <h3 className="mb-3 text-sm font-semibold uppercase tracking-wide text-muted-foreground">Nuova regola</h3>
        <form action={createAutomationRule} className="grid gap-3 sm:grid-cols-4">
          <label className="flex flex-col gap-1 text-sm">
            Nome
            <input name="name" required className="rounded-lg border border-input px-3 py-2" />
          </label>
          <label className="flex flex-col gap-1 text-sm">
            Evento
            <select name="eventType" required className="rounded-lg border border-input px-3 py-2">
              {Object.entries(EVENT_LABEL).map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          <label className="flex flex-col gap-1 text-sm">
            Attività
            <select name="taskType" required className="rounded-lg border border-input px-3 py-2">
              {Object.entries(TASK_LABEL).map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          <label className="flex flex-col gap-1 text-sm">
            Titolo attività
            <input name="title" required className="rounded-lg border border-input px-3 py-2" />
          </label>
          <button type="submit" className="justify-self-start rounded-lg bg-primary px-4 py-2 text-primary-foreground hover:bg-primary/85">
            Crea regola
          </button>
        </form>
      </section>

      <section className="rounded-xl border border-border bg-card p-4">
        <h3 className="mb-3 text-sm font-semibold uppercase tracking-wide text-muted-foreground">Regole</h3>
        {rules.data.length === 0 ? (
          <p className="text-sm text-muted-foreground">Nessuna regola configurata.</p>
        ) : (
          <table className="w-full text-left text-sm">
            <thead className="border-b border-border text-xs uppercase tracking-wide text-muted-foreground">
              <tr>
                <th className="py-2">Nome</th>
                <th className="py-2">Evento</th>
                <th className="py-2">Attività</th>
                <th className="py-2">Stato</th>
                <th className="py-2">Azione</th>
              </tr>
            </thead>
            <tbody>
              {rules.data.map((rule) => (
                <tr key={rule.id} data-testid="automation-rule" className="border-b border-border/60 last:border-0">
                  <td className="py-2">{rule.name}</td>
                  <td className="py-2">{EVENT_LABEL[rule.eventType] ?? rule.eventType}</td>
                  <td className="py-2">{rule.title}</td>
                  <td className="py-2">{rule.enabled ? "Attiva" : "Disattivata"}</td>
                  <td className="py-2">
                    <form action={toggleAutomationRule}>
                      <input type="hidden" name="id" value={rule.id} />
                      <input type="hidden" name="enabled" value={rule.enabled ? "false" : "true"} />
                      <button type="submit" className="rounded-lg border border-input px-3 py-1 text-xs hover:bg-muted/50">
                        {rule.enabled ? "Disattiva" : "Attiva"}
                      </button>
                    </form>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>

      <section className="rounded-xl border border-border bg-card p-4">
        <h3 className="mb-3 text-sm font-semibold uppercase tracking-wide text-muted-foreground">Registro esecuzioni</h3>
        {runs.data.length === 0 ? (
          <p className="text-sm text-muted-foreground">Nessuna esecuzione registrata.</p>
        ) : (
          <table className="w-full text-left text-sm">
            <thead className="border-b border-border text-xs uppercase tracking-wide text-muted-foreground">
              <tr>
                <th className="py-2">Regola</th>
                <th className="py-2">Evento</th>
                <th className="py-2">Esito</th>
                <th className="py-2">Dettaglio</th>
              </tr>
            </thead>
            <tbody>
              {runs.data.map((run) => (
                <tr key={run.id} data-testid="automation-run" className="border-b border-border/60 last:border-0">
                  <td className="py-2">{run.ruleName}</td>
                  <td className="py-2">{EVENT_LABEL[run.eventType] ?? run.eventType}</td>
                  <td className="py-2">{STATUS_LABEL[run.status]}</td>
                  <td className="py-2 text-xs text-muted-foreground">{run.detail ?? "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
    </div>
  );
}
