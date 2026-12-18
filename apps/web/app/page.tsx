import { redirect } from 'next/navigation';

import type { MeDto } from '@resmart/contracts';

import { API_URL, apiFetch } from '@/lib/api';

import { LoginForm } from './login-form';

export default async function LoginPage() {
  const me = await apiFetch<MeDto>('/me');
  if (me.status === 200) redirect('/rooms');

  return (
    <main className="flex min-h-screen items-center justify-center px-6">
      <section className="flex w-full max-w-sm flex-col gap-6">
        <header className="flex flex-col gap-1">
          <h1 className="text-2xl font-semibold tracking-tight">RESMART PMS</h1>
          <p className="text-sm text-muted-foreground">Accedi con le credenziali della struttura.</p>
        </header>
        <LoginForm apiBaseUrl={API_URL} />
      </section>
    </main>
  );
}
