import { redirect } from 'next/navigation';

import type { MeDto } from '@resmart/contracts';

import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { API_URL, apiFetch } from '@/lib/api';

import { LoginForm } from './login-form';

export default async function LoginPage() {
  const me = await apiFetch<MeDto>('/me');
  if (me.status === 200) redirect('/rooms');

  return (
    <main className="flex min-h-screen items-center justify-center px-6">
      <section className="flex w-full max-w-sm flex-col gap-4">
        <Card>
          <CardHeader>
            <CardTitle>
              <h1 className="text-2xl font-semibold tracking-tight">RESMART PMS</h1>
            </CardTitle>
            <p className="text-sm text-muted-foreground">Accedi con le credenziali della struttura.</p>
          </CardHeader>
          <CardContent>
            <LoginForm apiBaseUrl={API_URL} />
          </CardContent>
        </Card>
      </section>
    </main>
  );
}
