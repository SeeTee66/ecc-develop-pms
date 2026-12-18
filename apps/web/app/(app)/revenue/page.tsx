import { apiFetch } from '@/lib/api';
import {
  dismissRestrictionSuggestion,
  dismissRevenueSuggestion,
  generateRestrictionSuggestions,
  generateRevenueSuggestions
} from '@/app/actions';
import { FormAlert } from '@/components/form-alert';
import { PageHeader } from '@/components/page-header';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';

interface RevenueSuggestionDto {
  id: string;
  roomName: string;
  date: string;
  currentRate: { amount: number; currency: string };
  suggestedRate: { amount: number; currency: string };
  deltaPct: number;
  floor: { amount: number; currency: string };
  ceiling: { amount: number; currency: string };
  occupancy: number;
  pickupNights: number;
  rationale: string;
  status: 'open' | 'dismissed';
}

interface RestrictionSuggestionDto {
  id: string;
  roomName: string;
  date: string;
  currentMinStay: number | null;
  suggestedMinStay: number;
  occupancy: number;
  pickupNights: number;
  rationale: string;
  status: 'open' | 'dismissed';
}

function nights(value: number | null): string {
  return value === null ? 'nessuna' : `${value} ${value === 1 ? 'notte' : 'notti'}`;
}

function money(amount: number, currency: string): string {
  return `${(amount / 100).toFixed(2)} ${currency}`;
}

export default async function RevenuePage({
  searchParams
}: {
  searchParams: Promise<{ from?: string; to?: string; error?: string }>;
}) {
  const sp = await searchParams;
  const from = sp.from ?? '';
  const to = sp.to ?? '';
  const suggestions =
    from && to
      ? await apiFetch<RevenueSuggestionDto[]>(`/revenue/suggestions?from=${from}&to=${to}&status=open`)
      : { status: 200, data: [] as RevenueSuggestionDto[] };
  const restrictions =
    from && to
      ? await apiFetch<RestrictionSuggestionDto[]>(`/revenue/restriction-suggestions?from=${from}&to=${to}&status=open`)
      : { status: 200, data: [] as RestrictionSuggestionDto[] };

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Revenue assistito"
        description="Suggerimenti di prezzo e di permanenza minima spiegati, calcolati da occupazione e pickup reali. Sono solo raccomandazioni: nessuna tariffa e nessuna restrizione viene modificata automaticamente (autonomia A1, DEC-07b/DEC-08)."
      />

      {sp.error ? <FormAlert>Operazione non riuscita: intervallo non valido.</FormAlert> : null}

      <Card>
        <CardContent className="flex flex-col gap-4 text-sm">
          <form method="get" className="flex flex-wrap items-end gap-3">
            <div className="flex flex-col gap-2">
              <Label htmlFor="revenue-filter-from">Dal</Label>
              <Input id="revenue-filter-from" name="from" type="date" defaultValue={from} required />
            </div>
            <div className="flex flex-col gap-2">
              <Label htmlFor="revenue-filter-to">Al</Label>
              <Input id="revenue-filter-to" name="to" type="date" defaultValue={to} required />
            </div>
            <Button type="submit" variant="outline">
              Mostra
            </Button>
          </form>
          <form action={generateRevenueSuggestions} className="flex flex-wrap items-end gap-3">
            <div className="flex flex-col gap-2">
              <Label htmlFor="revenue-generate-from">Dal</Label>
              <Input id="revenue-generate-from" name="from" type="date" defaultValue={from} required />
            </div>
            <div className="flex flex-col gap-2">
              <Label htmlFor="revenue-generate-to">Al</Label>
              <Input id="revenue-generate-to" name="to" type="date" defaultValue={to} required />
            </div>
            <Button type="submit">Genera suggerimenti</Button>
          </form>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Raccomandazioni</CardTitle>
        </CardHeader>
        <CardContent>
          {suggestions.status > 299 ? (
            <p className="text-sm text-destructive">Suggerimenti non disponibili.</p>
          ) : suggestions.data.length === 0 ? (
            <p className="text-sm text-muted-foreground">Nessun suggerimento per l’intervallo scelto.</p>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Camera</TableHead>
                  <TableHead>Data</TableHead>
                  <TableHead>Attuale</TableHead>
                  <TableHead>Suggerita</TableHead>
                  <TableHead>Variazione</TableHead>
                  <TableHead>Occupazione</TableHead>
                  <TableHead>Motivazione</TableHead>
                  <TableHead>Azione</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {suggestions.data.map((s) => (
                  <TableRow key={s.id} data-testid="revenue-row">
                    <TableCell>{s.roomName}</TableCell>
                    <TableCell>{s.date}</TableCell>
                    <TableCell>{money(s.currentRate.amount, s.currentRate.currency)}</TableCell>
                    <TableCell className="font-medium">
                      {money(s.suggestedRate.amount, s.suggestedRate.currency)}
                    </TableCell>
                    <TableCell className={s.deltaPct > 0 ? 'text-success' : 'text-warning'} data-testid="revenue-delta">
                      {s.deltaPct > 0 ? '+' : ''}
                      {s.deltaPct}%
                    </TableCell>
                    <TableCell>{Math.round(s.occupancy * 100)}%</TableCell>
                    <TableCell className="max-w-md whitespace-normal text-xs text-muted-foreground">
                      {s.rationale}
                    </TableCell>
                    <TableCell>
                      <form action={dismissRevenueSuggestion}>
                        <input type="hidden" name="id" value={s.id} />
                        <input type="hidden" name="from" value={from} />
                        <input type="hidden" name="to" value={to} />
                        <Button type="submit" variant="outline" size="xs">
                          Ignora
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
          <CardTitle>Permanenza minima</CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          <form action={generateRestrictionSuggestions} className="flex flex-wrap items-end gap-3 text-sm">
            <div className="flex flex-col gap-2">
              <Label htmlFor="restriction-generate-from">Dal</Label>
              <Input id="restriction-generate-from" name="from" type="date" defaultValue={from} required />
            </div>
            <div className="flex flex-col gap-2">
              <Label htmlFor="restriction-generate-to">Al</Label>
              <Input id="restriction-generate-to" name="to" type="date" defaultValue={to} required />
            </div>
            <Button type="submit">Genera restrizioni</Button>
          </form>
          {restrictions.status > 299 ? (
            <p className="text-sm text-destructive">Suggerimenti di restrizione non disponibili.</p>
          ) : restrictions.data.length === 0 ? (
            <p className="text-sm text-muted-foreground">Nessun consiglio di permanenza minima per l’intervallo scelto.</p>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Camera</TableHead>
                  <TableHead>Data</TableHead>
                  <TableHead>Minimo attuale</TableHead>
                  <TableHead>Minimo suggerito</TableHead>
                  <TableHead>Occupazione</TableHead>
                  <TableHead>Motivazione</TableHead>
                  <TableHead>Azione</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {restrictions.data.map((r) => (
                  <TableRow key={r.id} data-testid="restriction-row">
                    <TableCell>{r.roomName}</TableCell>
                    <TableCell>{r.date}</TableCell>
                    <TableCell>{nights(r.currentMinStay)}</TableCell>
                    <TableCell className="font-medium" data-testid="restriction-suggested">
                      {nights(r.suggestedMinStay)}
                    </TableCell>
                    <TableCell>{Math.round(r.occupancy * 100)}%</TableCell>
                    <TableCell className="max-w-md whitespace-normal text-xs text-muted-foreground">
                      {r.rationale}
                    </TableCell>
                    <TableCell>
                      <form action={dismissRestrictionSuggestion}>
                        <input type="hidden" name="id" value={r.id} />
                        <input type="hidden" name="from" value={from} />
                        <input type="hidden" name="to" value={to} />
                        <Button type="submit" variant="outline" size="xs">
                          Ignora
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
    </div>
  );
}
