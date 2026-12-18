'use client';

import { useActionState, useState } from 'react';

import { mfaDisable, mfaEnable, mfaSetup, type MfaSetupState } from '@/app/actions';
import { FormAlert } from '@/components/form-alert';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';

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
      <Card className="border-success/30 bg-success/10">
        <CardHeader>
          <CardTitle className="text-success">MFA attiva</CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col gap-3">
          <p className="text-sm text-success">
            Salva questi codici di recupero: sono mostrati <strong>una sola volta</strong> e ogni codice funziona una volta sola.
          </p>
          <ul data-testid="recovery-codes" className="grid grid-cols-2 gap-2 font-mono text-sm text-success">
            {enableState.recoveryCodes.map((code) => (
              <li key={code} className="rounded bg-card px-2 py-1">{code}</li>
            ))}
          </ul>
        </CardContent>
      </Card>
    );
  }

  if (enabled) {
    return (
      <Card>
        <CardHeader>
          <CardTitle>MFA attiva</CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col gap-3">
          <p className="text-sm text-muted-foreground">
            Codici di recupero non usati: <strong>{recoveryCodesLeft}</strong>. Se sono finiti, disattiva e riattiva la MFA per
            generarne altri.
          </p>
          <form action={disableAction} className="flex flex-wrap items-end gap-3">
            <div className="flex flex-col gap-2 text-sm">
              <Label htmlFor="mfa-disable-password">Password per disattivare</Label>
              <Input id="mfa-disable-password" name="password" type="password" required autoComplete="current-password" />
            </div>
            <Button type="submit" variant="outline" disabled={disabling} className="border-destructive/40 text-destructive">
              {disabling ? 'Disattivazione…' : 'Disattiva MFA'}
            </Button>
          </form>
          {disableState.error ? <FormAlert>{disableState.error}</FormAlert> : null}
          {disableState.ok ? <p role="status" className="text-sm text-success">MFA disattivata.</p> : null}
        </CardContent>
      </Card>
    );
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>Attiva l’autenticazione a due fattori</CardTitle>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        <p className="text-sm text-muted-foreground">
          Consigliata per amministratori e direttori: oltre alla password serve un codice temporaneo dell’app authenticator.
        </p>

        {!setup.secret ? (
          <Button type="button" onClick={start} className="self-start">
            Avvia configurazione
          </Button>
        ) : (
          <div className="flex flex-col gap-3">
            <p className="text-sm text-foreground/80">
              Aggiungi questo segreto all’app authenticator (Google Authenticator, 1Password, Aegis…), poi inserisci il codice
              mostrato.
            </p>
            <code data-testid="mfa-secret" className="block break-all rounded bg-muted px-3 py-2 font-mono text-sm">
              {setup.secret}
            </code>
            <p className="break-all text-xs text-muted-foreground">{setup.otpauthUri}</p>
            <form action={enableAction} className="flex flex-wrap items-end gap-3">
              <div className="flex flex-col gap-2 text-sm">
                <Label htmlFor="mfa-setup-code-input">Codice a 6 cifre</Label>
                <Input
                  id="mfa-setup-code-input"
                  name="code"
                  inputMode="numeric"
                  required
                  maxLength={6}
                  data-testid="mfa-setup-code"
                  className="font-mono tracking-widest"
                />
              </div>
              <Button type="submit" disabled={enabling}>
                {enabling ? 'Verifica…' : 'Attiva MFA'}
              </Button>
            </form>
            {enableState.error ? <FormAlert>{enableState.error}</FormAlert> : null}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
