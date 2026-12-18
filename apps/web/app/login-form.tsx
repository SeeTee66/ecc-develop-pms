'use client';

import { useActionState } from 'react';

import { login, verifyMfaLogin, type LoginState } from './actions';
import { FormAlert } from '@/components/form-alert';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';

const initial: LoginState = {};

export function LoginForm({ apiBaseUrl }: { apiBaseUrl: string }) {
  const [state, formAction, pending] = useActionState(login, initial);
  const [mfaState, mfaAction, mfaPending] = useActionState(verifyMfaLogin, initial);

  // Password accepted but the account has a second factor: only 6 digits are asked.
  if (state.mfaChallenge) {
    return (
      <form action={mfaAction} className="flex w-full max-w-sm flex-col gap-4">
        <input type="hidden" name="challenge" value={state.mfaChallenge} />
        <p className="text-sm text-muted-foreground">
          Codice dall’app authenticator (6 cifre) oppure un codice di recupero.
        </p>
        <div className="flex flex-col gap-2 text-sm font-medium">
          <Label htmlFor="login-mfa-code">Codice</Label>
          <Input
            id="login-mfa-code"
            name="code"
            inputMode="numeric"
            autoComplete="one-time-code"
            autoFocus
            required
            data-testid="mfa-code"
            className="bg-card text-base tracking-widest"
          />
        </div>

        {mfaState.error ? <FormAlert>{mfaState.error}</FormAlert> : null}

        <Button type="submit" disabled={mfaPending}>
          {mfaPending ? 'Verifica…' : 'Verifica'}
        </Button>
      </form>
    );
  }

  return (
    <form action={formAction} className="flex w-full max-w-sm flex-col gap-4">
      <div className="flex flex-col gap-2 text-sm font-medium">
        <Label htmlFor="login-email">Email</Label>
        <Input id="login-email" name="email" type="email" autoComplete="username" required className="bg-card text-base" />
      </div>
      <div className="flex flex-col gap-2 text-sm font-medium">
        <Label htmlFor="login-password">Password</Label>
        <Input
          id="login-password"
          name="password"
          type="password"
          autoComplete="current-password"
          required
          className="bg-card text-base"
        />
      </div>

      {state.error ? <FormAlert>{state.error}</FormAlert> : null}

      <Button type="submit" disabled={pending}>
        {pending ? 'Accesso…' : 'Accedi'}
      </Button>

      <p className="text-xs text-muted-foreground">API: {apiBaseUrl}</p>
    </form>
  );
}
