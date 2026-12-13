'use client';

import { useActionState } from 'react';

import { login, verifyMfaLogin, type LoginState } from './actions';

const initial: LoginState = {};

export function LoginForm({ apiBaseUrl }: { apiBaseUrl: string }) {
  const [state, formAction, pending] = useActionState(login, initial);
  const [mfaState, mfaAction, mfaPending] = useActionState(verifyMfaLogin, initial);

  // Password accepted but the account has a second factor: only 6 digits are asked.
  if (state.mfaChallenge) {
    return (
      <form action={mfaAction} className="flex w-full max-w-sm flex-col gap-4">
        <input type="hidden" name="challenge" value={state.mfaChallenge} />
        <p className="text-sm text-stone-600">
          Codice dall’app authenticator (6 cifre) oppure un codice di recupero.
        </p>
        <label className="flex flex-col gap-1 text-sm font-medium">
          Codice
          <input
            name="code"
            inputMode="numeric"
            autoComplete="one-time-code"
            autoFocus
            required
            data-testid="mfa-code"
            className="rounded-lg border border-stone-300 bg-white px-3 py-2 text-base tracking-widest outline-none focus:border-stone-500"
          />
        </label>

        {mfaState.error ? (
          <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">
            {mfaState.error}
          </p>
        ) : null}

        <button
          type="submit"
          disabled={mfaPending}
          className="rounded-lg bg-stone-900 px-4 py-2 text-white transition hover:bg-stone-700 disabled:opacity-50"
        >
          {mfaPending ? 'Verifica…' : 'Verifica'}
        </button>
      </form>
    );
  }

  return (
    <form action={formAction} className="flex w-full max-w-sm flex-col gap-4">
      <label className="flex flex-col gap-1 text-sm font-medium">
        Email
        <input
          name="email"
          type="email"
          autoComplete="username"
          required
          className="rounded-lg border border-stone-300 bg-white px-3 py-2 text-base outline-none focus:border-stone-500"
        />
      </label>
      <label className="flex flex-col gap-1 text-sm font-medium">
        Password
        <input
          name="password"
          type="password"
          autoComplete="current-password"
          required
          className="rounded-lg border border-stone-300 bg-white px-3 py-2 text-base outline-none focus:border-stone-500"
        />
      </label>

      {state.error ? (
        <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">
          {state.error}
        </p>
      ) : null}

      <button
        type="submit"
        disabled={pending}
        className="rounded-lg bg-stone-900 px-4 py-2 text-white transition hover:bg-stone-700 disabled:opacity-50"
      >
        {pending ? 'Accesso…' : 'Accedi'}
      </button>

      <p className="text-xs text-stone-500">API: {apiBaseUrl}</p>
    </form>
  );
}
