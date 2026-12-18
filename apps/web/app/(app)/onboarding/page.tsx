import Link from 'next/link';

import { apiFetch } from '@/lib/api';
import { PageHeader } from '@/components/page-header';
import { Card, CardContent } from '@/components/ui/card';

interface RoomDto {
  id: string;
  name: string;
}

interface RatePlanDto {
  id: string;
  name: string;
}

interface MeDto {
  user: { name: string; role: string };
  tenant: { name: string; slug: string; currency: string; timezone: string };
}

export default async function OnboardingPage() {
  const [me, rooms, rates] = await Promise.all([
    apiFetch<MeDto>('/me'),
    apiFetch<RoomDto[]>('/rooms'),
    apiFetch<RatePlanDto[]>('/rates')
  ]);

  const roomCount = rooms.status <= 299 ? rooms.data.length : 0;
  const rateCount = rates.status <= 299 ? rates.data.length : 0;

  const steps = [
    {
      title: 'Struttura configurata',
      detail: me.status <= 299 ? `${me.data.tenant.name} · ${me.data.tenant.timezone} · ${me.data.tenant.currency}` : 'dati non disponibili',
      done: me.status <= 299,
      href: '/'
    },
    {
      title: 'Camere censite',
      detail: roomCount === 0 ? 'Nessuna camera: aggiungi almeno una camera vendibile.' : `${roomCount} camere in inventario.`,
      done: roomCount > 0,
      href: '/rooms'
    },
    {
      title: 'Tariffe attive',
      detail: rateCount === 0 ? 'Nessun piano tariffario: le prenotazioni usano la tariffa base della camera.' : `${rateCount} piani tariffari configurati.`,
      done: rateCount > 0,
      href: '/rates'
    },
    {
      title: 'Canale di distribuzione',
      detail: 'Invio ARI in sandbox pronto; il canale reale richiede contratto e credenziali.',
      done: false,
      href: '/planning'
    }
  ];

  const completed = steps.filter((s) => s.done).length;

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Avvio struttura"
        description={`${completed} di ${steps.length} passi completati. Nessun passo è obbligatorio per iniziare a vendere, ma ognuno aggiunge controllo.`}
      />

      <ol className="flex flex-col gap-3">
        {steps.map((step, index) => (
          <li key={step.title}>
            <Card>
              <CardContent className="flex items-start gap-3">
                <span
                  className={`mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-xs font-semibold ${
                    step.done ? 'bg-success text-success-foreground' : 'bg-muted text-muted-foreground'
                  }`}
                  aria-hidden
                >
                  {step.done ? '✓' : index + 1}
                </span>
                <div className="flex-1">
                  <h3 className="text-sm font-semibold">{step.title}</h3>
                  <p className="text-sm text-muted-foreground">{step.detail}</p>
                </div>
                <Link className="text-sm underline" href={step.href}>
                  Apri
                </Link>
              </CardContent>
            </Card>
          </li>
        ))}
      </ol>

      <p className="text-sm text-muted-foreground">
        <Link className="underline" href="/analytics">
          Vai all&apos;andamento commerciale
        </Link>
      </p>
    </div>
  );
}
