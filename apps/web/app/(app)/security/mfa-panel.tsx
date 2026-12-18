'use client';

import { useActionState, useState } from 'react';

import { mfaDisable, mfaEnable, mfaSetup, type MfaSetupState } from '@/app/actions';

const initial: MfaSetupState = {};

export function MfaPanel({ enabled, recoveryCodesLeft }: { enabled: boolean; recoveryCodesLeft: number }) {
  const [setup, setSetup] = useState<MfaSetupState>({});
  const [enableState, enableAction, enabling] = useActionState(mfaEnable, initial);
  const [disableState, disableAction, disabling] = useActionState(mfaDisable, initial);

  async function start() {
    setSetup(await mfaSetup());
  }

  if (enableState.recoveryCodes) {
    return (
      <div className="space-y-3 rounded-xl border border-success/30 bg-success/10 p-4">
        <h2 className="text-lg font-semibold text-success">MFA attiva</h2>
        <p className="text-sm text-success">
          Salva questi codici di recupero: sono mostrati <strong>una sola volta</strong> e ogni codice funziona una volta sola.
        </p>
        <ul data-testid="recovery-codes" className="grid grid-cols-2 gap-2 font-mono text-sm text-success">
          {enableState.recoveryCodes.map((code) => (
            <li key={code} className="rounded bg-card px-2 py-1">{code}</li>
          ))}
        </ul>
      </div>
    );
  }

  if (enabled) {
    return (
      <div className="space-y-3 rounded-xl border border-border bg-card p-4">
        <h2 className="text-lg font-semibold">MFA attiva</h2>
        <p className="text-sm text-muted-foreground">
          Codici di recupero non usati: <strong>{recoveryCodesLeft}</strong>. Se sono finiti, disattiva e riattiva la MFA per
          generarne altri.
        </p>
        <form action={disableAction} className="flex flex-wrap items-end gap-3">
          <label className="text-sm">
            <span className="mb-1 block text-muted-foreground">Password per disattivare</span>
            <input name="password" type="password" required autoComplete="current-password" className="rounded-lg border border-input px-3 py-2" />
          </label>
          <button type="submit" disabled={disabling} className="rounded-lg border border-destructive/40 px-4 py-2 text-sm text-destructive hover:bg-destructive/10">
            {disabling ? 'Disattivazione…' : 'Disattiva MFA'}
          </button>
        </form>
        {disableState.error ? <p role="alert" className="text-sm text-destructive">{disableState.error}</p> : null}
        {disableState.ok ? <p role="status" className="text-sm text-success">MFA disattivata.</p> : null}
      </div>
    );
  }

  return (
    <div className="space-y-3 rounded-xl border border-border bg-card p-4">
      <h2 className="text-lg font-semibold">Attiva l’autenticazione a due fattori</h2>
      <p className="text-sm text-muted-foreground">
        Consigliata per amministratori e direttori: oltre alla password serve un codice temporaneo dell’app authenticator.
      </p>

      {!setup.secret ? (
        <button type="button" onClick={start} className="rounded-lg bg-primary px-4 py-2 text-primary-foreground hover:bg-primary/85">
          Avvia configurazione
        </button>
      ) : (
        <div className="space-y-3">
          <p className="text-sm text-foreground/80">
            Aggiungi questo segreto all’app authenticator (Google Authenticator, 1Password, Aegis…), poi inserisci il codice
            mostrato.
          </p>
          <code data-testid="mfa-secret" className="block break-all rounded bg-muted px-3 py-2 font-mono text-sm">{setup.secret}</code>
          <p className="break-all text-xs text-muted-foreground">{setup.otpauthUri}</p>
          <form action={enableAction} className="flex flex-wrap items-end gap-3">
            <label className="text-sm">
              <span className="mb-1 block text-muted-foreground">Codice a 6 cifre</span>
              <input name="code" inputMode="numeric" required maxLength={6} data-testid="mfa-setup-code" className="rounded-lg border border-input px-3 py-2 font-mono tracking-widest" />
            </label>
            <button type="submit" disabled={enabling} className="rounded-lg bg-primary px-4 py-2 text-primary-foreground hover:bg-primary/85">
              {enabling ? 'Verifica…' : 'Attiva MFA'}
            </button>
          </form>
          {enableState.error ? <p role="alert" className="text-sm text-destructive">{enableState.error}</p> : null}
        </div>
      )}
    </div>
  );
}
