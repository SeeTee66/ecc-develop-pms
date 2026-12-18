import { apiFetch } from '@/lib/api';
import { anonymiseGuest, createGuest, setGuestConsent } from '@/app/actions';
import { FormAlert } from '@/components/form-alert';
import { PageHeader } from '@/components/page-header';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';

interface GuestDto {
  id: string;
  firstName: string;
  lastName: string;
  email: string | null;
  phone: string | null;
  marketingConsent: boolean;
  anonymisedAt: string | null;
}

export default async function GuestsPage({
  searchParams
}: {
  searchParams: Promise<{ q?: string; error?: string }>;
}) {
  const sp = await searchParams;
  const guests = await apiFetch<GuestDto[]>(`/guests${sp.q ? `?q=${encodeURIComponent(sp.q)}` : ''}`);

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Ospiti"
        description="Anagrafica unica della struttura. Il consenso marketing è registrato con fonte e data; la cancellazione GDPR mantiene lo storico del soggiorno."
      />

      <Card>
        <CardContent className="flex flex-col gap-3">
          <form method="get" className="flex flex-wrap items-end gap-3 text-sm">
            <div className="flex flex-col gap-2">
              <Label htmlFor="guests-search">Cerca</Label>
              <Input id="guests-search" name="q" defaultValue={sp.q ?? ''} placeholder="nome o email" />
            </div>
            <Button type="submit">Cerca</Button>
          </form>
          {sp.error ? (
            <FormAlert>Operazione non riuscita: email già censita o dato non valido.</FormAlert>
          ) : null}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Nuovo ospite</CardTitle>
        </CardHeader>
        <CardContent>
          <form action={createGuest} className="grid gap-3 sm:grid-cols-5">
            <div className="flex flex-col gap-2 text-sm">
              <Label htmlFor="guest-first-name">Nome</Label>
              <Input id="guest-first-name" name="firstName" required />
            </div>
            <div className="flex flex-col gap-2 text-sm">
              <Label htmlFor="guest-last-name">Cognome</Label>
              <Input id="guest-last-name" name="lastName" required />
            </div>
            <div className="flex flex-col gap-2 text-sm">
              <Label htmlFor="guest-email">Email</Label>
              <Input id="guest-email" name="email" type="email" />
            </div>
            <div className="flex flex-col gap-2 text-sm">
              <Label htmlFor="guest-phone">Telefono</Label>
              <Input id="guest-phone" name="phone" />
            </div>
            <Button type="submit" className="self-end">
              Aggiungi ospite
            </Button>
          </form>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Registro</CardTitle>
        </CardHeader>
        <CardContent>
          {guests.status > 299 ? (
            <p className="text-sm text-destructive">Registro non disponibile.</p>
          ) : guests.data.length === 0 ? (
            <p className="text-sm text-muted-foreground">Nessun ospite censito.</p>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Ospite</TableHead>
                  <TableHead>Email</TableHead>
                  <TableHead>Consenso</TableHead>
                  <TableHead>Azioni</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {guests.data.map((guest) => (
                  <TableRow key={guest.id}>
                    <TableCell>
                      {guest.firstName} {guest.lastName}
                    </TableCell>
                    <TableCell>{guest.email ?? '—'}</TableCell>
                    <TableCell>
                      <span className={guest.marketingConsent ? 'text-success' : 'text-muted-foreground'}>
                        {guest.marketingConsent ? 'Marketing sì' : 'Marketing no'}
                      </span>
                    </TableCell>
                    <TableCell>
                      <div className="flex flex-wrap gap-2">
                        <form action={setGuestConsent}>
                          <input type="hidden" name="id" value={guest.id} />
                          <input type="hidden" name="granted" value={guest.marketingConsent ? 'false' : 'true'} />
                          <Button type="submit" variant="outline" size="xs">
                            {guest.marketingConsent ? 'Revoca consenso' : 'Registra consenso'}
                          </Button>
                        </form>
                        <form action={anonymiseGuest}>
                          <input type="hidden" name="id" value={guest.id} />
                          <Button type="submit" variant="destructive" size="xs">
                            Anonimizza (GDPR)
                          </Button>
                        </form>
                      </div>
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
