import { createRateAdjustment, createRatePlan, deactivateRate, deactivateRateAdjustment } from '@/app/actions';
import { FormAlert } from '@/components/form-alert';
import { PageHeader } from '@/components/page-header';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { apiFetch } from '@/lib/api';
import { nativeSelectClass } from '@/lib/ui';
import type { RateAdjustmentDto, RatePlanDto, RateQuoteDto, RoomDto } from '@resmart/contracts';

export default async function RatesPage({
  searchParams
}: {
  searchParams: Promise<{ roomId?: string; from?: string; to?: string; occupancy?: string; error?: string }>;
}) {
  const sp = await searchParams;
  const [plans, rooms, adjustments] = await Promise.all([apiFetch<RatePlanDto[]>('/rates'), apiFetch<RoomDto[]>('/rooms'), apiFetch<RateAdjustmentDto[]>('/rates/adjustments')]);

  const planList = plans.status === 200 ? plans.data : [];
  const roomList = rooms.status === 200 ? rooms.data : [];
  const adjustmentList = adjustments.status === 200 ? adjustments.data : [];
  const roomName = new Map(roomList.map((r) => [r.id, r.name]));

  let quote: RateQuoteDto | null = null;
  if (sp.roomId && sp.from && sp.to) {
    const res = await apiFetch<RateQuoteDto>(
      `/rates/quote?roomId=${encodeURIComponent(sp.roomId)}&checkIn=${encodeURIComponent(sp.from)}&checkOut=${encodeURIComponent(sp.to)}&occupancy=${encodeURIComponent(sp.occupancy ?? '1')}`
    );
    quote = res.status === 200 ? res.data : null;
  }

  const euro = (minor: number): string => (minor / 100).toFixed(2);

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Tariffe"
        description="Piani tariffari per periodo e camera (o per tutta la struttura). In caso di sovrapposizione vince la camera specifica, poi la priorità più alta; un conflitto irrisolto blocca il preventivo."
      />

      {sp.error ? (
        <FormAlert>Operazione non riuscita: verifica date, importo e priorità.</FormAlert>
      ) : null}

      <Card>
        <CardHeader>
          <CardTitle>Nuovo piano</CardTitle>
        </CardHeader>
        <CardContent>
          <form action={createRatePlan} data-testid="flat-plan-form" className="flex flex-wrap items-end gap-3">
            <div className="flex min-w-44 flex-col gap-2">
              <Label htmlFor="flat-plan-name">Nome</Label>
              <Input id="flat-plan-name" name="name" required placeholder="Alta stagione" />
            </div>
            <div className="flex flex-col gap-2">
              <Label htmlFor="flat-plan-room">Camera</Label>
              <select id="flat-plan-room" name="roomId" defaultValue="" className={`${nativeSelectClass} min-w-40`}>
                <option value="">Tutta la struttura</option>
                {roomList.map((room) => (
                  <option key={room.id} value={room.id}>
                    {room.name}
                  </option>
                ))}
              </select>
            </div>
            <div className="flex flex-col gap-2">
              <Label htmlFor="flat-plan-amount">Prezzo/notte (EUR)</Label>
              <Input
                id="flat-plan-amount"
                name="amount"
                type="number"
                min="1"
                step="0.01"
                required
                placeholder="120.00"
                className="w-32"
              />
            </div>
            <div className="flex flex-col gap-2">
              <Label htmlFor="flat-plan-from">Dal</Label>
              <Input id="flat-plan-from" name="validFrom" type="date" required />
            </div>
            <div className="flex flex-col gap-2">
              <Label htmlFor="flat-plan-to">Al</Label>
              <Input id="flat-plan-to" name="validTo" type="date" required />
            </div>
            <div className="flex flex-col gap-2">
              <Label htmlFor="flat-plan-priority">Priorità</Label>
              <Input id="flat-plan-priority" name="priority" type="number" min="0" defaultValue="0" className="w-20" />
            </div>
            <Button type="submit">Aggiungi piano</Button>
          </form>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Nuovo piano derivato</CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col gap-3">
          <p className="text-xs text-muted-foreground">
            Il prezzo deriva da un piano esistente con differenza fissa o percentuale e arrotondamento esplicito;
            il preventivo lo ricalcola ogni notte e non lo memorizza.
          </p>
          <form action={createRatePlan} data-testid="derived-plan-form" className="flex flex-wrap items-end gap-3">
            <div className="flex min-w-44 flex-col gap-2">
              <Label htmlFor="derived-plan-name">Nome</Label>
              <Input id="derived-plan-name" name="name" required placeholder="Non rimborsabile" />
            </div>
            <div className="flex flex-col gap-2">
              <Label htmlFor="derived-plan-room">Camera</Label>
              <select id="derived-plan-room" name="roomId" defaultValue="" className={`${nativeSelectClass} min-w-36`}>
                <option value="">Tutta la struttura</option>
                {roomList.map((room) => (
                  <option key={room.id} value={room.id}>{room.name}</option>
                ))}
              </select>
            </div>
            <div className="flex flex-col gap-2">
              <Label htmlFor="derived-plan-base">Piano base</Label>
              <select
                id="derived-plan-base"
                name="derivationBasePlanId"
                required
                data-testid="derivation-base"
                defaultValue=""
                className={`${nativeSelectClass} min-w-40`}
              >
                <option value="" disabled>Seleziona un piano</option>
                {planList.filter((p) => p.amount !== null).map((p) => (
                  <option key={p.id} value={p.id}>{p.name}</option>
                ))}
              </select>
            </div>
            <div className="flex flex-col gap-2">
              <Label htmlFor="derived-plan-kind">Tipo</Label>
              <select id="derived-plan-kind" name="derivationKind" defaultValue="percent" className={`${nativeSelectClass} w-44`}>
                <option value="percent">Percentuale</option>
                <option value="fixed">Importo fisso per notte</option>
              </select>
            </div>
            <div className="flex flex-col gap-2">
              <Label htmlFor="derived-plan-value">Valore (percentuale o EUR)</Label>
              <Input
                id="derived-plan-value"
                name="derivationValue"
                type="number"
                step="0.01"
                required
                placeholder="10 oppure -10"
                className="w-36"
              />
            </div>
            <div className="flex flex-col gap-2">
              <Label htmlFor="derived-plan-rounding">Arrotondamento</Label>
              <select id="derived-plan-rounding" name="rounding" defaultValue="none" className={`${nativeSelectClass} w-40`}>
                <option value="none">Nessuno</option>
                <option value="up">Per eccesso</option>
                <option value="down">Per difetto</option>
                <option value="nearest">Al piu vicino</option>
              </select>
            </div>
            <div className="flex flex-col gap-2">
              <Label htmlFor="derived-plan-from">Dal</Label>
              <Input id="derived-plan-from" name="validFrom" type="date" required />
            </div>
            <div className="flex flex-col gap-2">
              <Label htmlFor="derived-plan-to">Al</Label>
              <Input id="derived-plan-to" name="validTo" type="date" required />
            </div>
            <div className="flex flex-col gap-2">
              <Label htmlFor="derived-plan-priority">Priorita</Label>
              <Input id="derived-plan-priority" name="priority" type="number" min="0" defaultValue="0" className="w-20" />
            </div>
            <Button type="submit">Aggiungi piano derivato</Button>
          </form>
        </CardContent>
      </Card>

      <section>
        <Card>
        <CardHeader>
          <CardTitle>Preventivo notte per notte</CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          <form method="get" className="flex flex-wrap items-end gap-3">
            <div className="flex flex-col gap-2">
              <Label htmlFor="quote-room">Camera</Label>
              <select
                id="quote-room"
                name="roomId"
                defaultValue={sp.roomId ?? roomList[0]?.id ?? ''}
                required
                className={`${nativeSelectClass} min-w-40`}
              >
                {roomList.map((room) => (
                  <option key={room.id} value={room.id}>
                    {room.name}
                  </option>
                ))}
              </select>
            </div>
            <div className="flex flex-col gap-2">
              <Label htmlFor="quote-from">Dal</Label>
              <Input id="quote-from" name="from" type="date" defaultValue={sp.from} required />
            </div>
            <div className="flex flex-col gap-2">
              <Label htmlFor="quote-to">Al</Label>
              <Input id="quote-to" name="to" type="date" defaultValue={sp.to} required />
            </div>
            <div className="flex flex-col gap-2">
              <Label htmlFor="quote-occupancy">Ospiti</Label>
              <Input
                id="quote-occupancy"
                name="occupancy"
                type="number"
                min="1"
                max="10"
                defaultValue={sp.occupancy ?? '1'}
                className="w-20"
              />
            </div>
            <Button type="submit" variant="outline">
              Calcola
            </Button>
          </form>

          {quote ? (
            <div className="mt-2 flex flex-col gap-3">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Notte</TableHead>
                    <TableHead>Prezzo</TableHead>
                    <TableHead>Piano</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {quote.nights.map((night) => (
                    <TableRow key={night.date}>
                      <TableCell>{night.date}</TableCell>
                      <TableCell>{euro(night.amount.amount)} EUR</TableCell>
                      <TableCell className="text-muted-foreground">
                        {night.planId ? planList.find((p) => p.id === night.planId)?.name ?? night.planId : 'tariffa base camera'}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
              <p className="text-sm">Subtotale notti: {euro(quote.subtotal.amount)} EUR</p>
              {quote.adjustments.length > 0 ? (
                <Table data-testid="quote-adjustments">
                  <TableHeader>
                    <TableRow>
                      <TableHead>Supplemento / sconto</TableHead>
                      <TableHead>Dettaglio</TableHead>
                      <TableHead>Importo</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {quote.adjustments.map((line) => (
                      <TableRow key={line.adjustmentId}>
                        <TableCell>{line.name}</TableCell>
                        <TableCell className="text-muted-foreground">{line.detail}</TableCell>
                        <TableCell>{euro(line.amount.amount)} EUR</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              ) : (
                <p className="text-sm text-muted-foreground">Nessun supplemento o sconto applicato.</p>
              )}
              <p className="text-sm font-medium" data-testid="quote-total">
                Totale {quote.nights.length} notti: {euro(quote.total.amount)} EUR
              </p>
              {quote.restrictions.sellable ? (
                <p className="text-sm text-success">Nessuna restrizione attiva per questo soggiorno.</p>
              ) : (
                <p role="alert" className="rounded-lg border border-warning/30 bg-warning/10 px-3 py-2 text-sm text-warning">
                  Offerta non vendibile: {quote.restrictions.violations.map((v) => v.message).join('; ')}
                </p>
              )}
            </div>
          ) : sp.roomId ? (
            <p className="text-sm text-destructive">Preventivo non disponibile: conflitto di piani o date non valide.</p>
          ) : null}
        </CardContent>
        </Card>
      </section>

      <Card>
        <CardHeader>
          <CardTitle>Supplementi e sconti (non fiscale)</CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col gap-3">
          <p className="text-xs text-muted-foreground">
            Regole esplicite applicate dal loader unico del preventivo: il totale esposto e sempre subtotale piu righe. Imposte e aliquote restano fuori perimetro (B.6).
          </p>
          <form action={createRateAdjustment} data-testid="adjustment-form" className="flex flex-wrap items-end gap-3">
            <div className="flex flex-col gap-2">
              <Label htmlFor="adjustment-kind">Tipo</Label>
              <select
                id="adjustment-kind"
                name="kind"
                defaultValue="occupancy_supplement"
                className={`${nativeSelectClass} w-52`}
              >
                <option value="occupancy_supplement">Supplemento occupazione</option>
                <option value="discount">Sconto / promozione</option>
              </select>
            </div>
            <div className="flex min-w-44 flex-col gap-2">
              <Label htmlFor="adjustment-name">Nome regola</Label>
              <Input id="adjustment-name" name="name" required placeholder="Terzo letto" />
            </div>
            <div className="flex flex-col gap-2">
              <Label htmlFor="adjustment-room">Camera</Label>
              <select id="adjustment-room" name="roomId" defaultValue="" className={`${nativeSelectClass} min-w-36`}>
                <option value="">Tutta la struttura</option>
                {roomList.map((room) => (
                  <option key={room.id} value={room.id}>
                    {room.name}
                  </option>
                ))}
              </select>
            </div>
            <div className="flex flex-col gap-2">
              <Label htmlFor="adjustment-from">Dal</Label>
              <Input id="adjustment-from" name="validFrom" type="date" required />
            </div>
            <div className="flex flex-col gap-2">
              <Label htmlFor="adjustment-to">Al</Label>
              <Input id="adjustment-to" name="validTo" type="date" required />
            </div>
            <div className="flex flex-col gap-2">
              <Label htmlFor="adjustment-min-nights">Min notti</Label>
              <Input id="adjustment-min-nights" name="minNights" type="number" min="1" className="w-20" />
            </div>
            <div className="flex flex-col gap-2">
              <Label htmlFor="adjustment-included">Persone incluse</Label>
              <Input
                id="adjustment-included"
                name="includedOccupancy"
                type="number"
                min="0"
                max="10"
                defaultValue="2"
                className="w-24"
              />
            </div>
            <div className="flex flex-col gap-2">
              <Label htmlFor="adjustment-extra">Extra per persona (EUR)</Label>
              <Input
                id="adjustment-extra"
                name="extraPerson"
                type="number"
                min="0"
                step="0.01"
                placeholder="30.00"
                className="w-32"
              />
            </div>
            <div className="flex flex-col gap-2">
              <Label htmlFor="adjustment-percent">Sconto %</Label>
              <Input id="adjustment-percent" name="percent" type="number" min="1" max="100" className="w-20" />
            </div>
            <div className="flex flex-col gap-2">
              <Label htmlFor="adjustment-amount">Sconto fisso (EUR/notte)</Label>
              <Input id="adjustment-amount" name="amount" type="number" min="0" step="0.01" className="w-28" />
            </div>
            <div className="flex flex-col gap-2">
              <Label htmlFor="adjustment-max-occupancy">Max occupazione</Label>
              <Input id="adjustment-max-occupancy" name="maxOccupancy" type="number" min="1" max="10" className="w-24" />
            </div>
            <Button type="submit">Aggiungi regola</Button>
          </form>
        </CardContent>
      </Card>

      <Card>
        <CardContent>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Regola</TableHead>
                <TableHead>Tipo</TableHead>
                <TableHead>Ambito</TableHead>
                <TableHead>Condizioni</TableHead>
                <TableHead>Effetto</TableHead>
                <TableHead>Ritira</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {adjustmentList.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={6} className="h-20 text-center text-muted-foreground">
                    Nessun supplemento o sconto attivo.
                  </TableCell>
                </TableRow>
              ) : (
                adjustmentList.map((rule) => (
                  <TableRow key={rule.id} data-testid="adjustment-row">
                    <TableCell className="font-medium">{rule.name}</TableCell>
                    <TableCell>{rule.kind === 'occupancy_supplement' ? 'Supplemento' : 'Sconto'}</TableCell>
                    <TableCell>{rule.roomId ? roomName.get(rule.roomId) ?? rule.roomId : 'Struttura'}</TableCell>
                    <TableCell>
                      {rule.validFrom} - {rule.validTo}
                      {rule.minNights ? ' | min ' + rule.minNights + ' notti' : ''}
                    </TableCell>
                    <TableCell>
                      {rule.kind === 'occupancy_supplement'
                        ? 'oltre ' + (rule.includedOccupancy ?? 0) + ' persone: ' + euro(rule.extraPerson?.amount ?? 0) + ' EUR/persona/notte'
                        : rule.percent !== null
                          ? rule.percent + '% sul subtotale'
                          : euro(rule.amount?.amount ?? 0) + ' EUR/notte'}
                    </TableCell>
                    <TableCell>
                      <form action={deactivateRateAdjustment} className="flex items-center gap-2">
                        <input type="hidden" name="id" value={rule.id} />
                        <Input name="reason" required placeholder="motivo" className="w-28" />
                        <Button type="submit" variant="outline" size="sm">
                          Ritira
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
                <TableHead>Piano</TableHead>
                <TableHead>Ambito</TableHead>
                <TableHead>Periodo</TableHead>
                <TableHead>Prezzo</TableHead>
                <TableHead>Priorità</TableHead>
                <TableHead>Ritira</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {planList.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={6} className="h-20 text-center text-muted-foreground">
                    Nessun piano attivo.
                  </TableCell>
                </TableRow>
              ) : (
                planList.map((plan) => (
                  <TableRow key={plan.id}>
                    <TableCell className="font-medium">{plan.name}</TableCell>
                    <TableCell>{plan.roomId ? roomName.get(plan.roomId) ?? plan.roomId : 'Struttura'}</TableCell>
                    <TableCell>
                      {plan.validFrom} → {plan.validTo}
                    </TableCell>
                    <TableCell>
                      {plan.amount ? (
                        euro(plan.amount.amount) + ' EUR'
                      ) : plan.derivation ? (
                        <span className="text-muted-foreground">
                          {(plan.derivation.kind === 'percent' ? plan.derivation.value + '%' : euro(plan.derivation.value) + ' EUR') + ' da ' + (planList.find((p) => p.id === plan.derivation?.basePlanId)?.name ?? 'piano base')}
                        </span>
                      ) : (
                        <span className="text-muted-foreground">-</span>
                      )}
                      {plan.daysOfWeek ? ` (${plan.daysOfWeek.join(', ')})` : ''}
                    </TableCell>
                    <TableCell>{plan.priority}</TableCell>
                    <TableCell>
                      <form action={deactivateRate} className="flex items-center gap-2">
                        <input type="hidden" name="id" value={plan.id} />
                        <Input name="reason" required placeholder="motivo" className="w-32" />
                        <Button type="submit" variant="outline" size="sm">
                          Ritira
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
    </div>
  );
}
