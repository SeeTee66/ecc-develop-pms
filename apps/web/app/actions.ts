'use server';

import { revalidatePath } from 'next/cache';
import { cookies, headers } from 'next/headers';
import { redirect } from 'next/navigation';

import type { LoginResponse } from '@resmart/contracts';

import { buildBatchPayload, fieldsFromFormData, queryString } from '@/lib/calendar-batch';

import { API_URL, apiFetch, TOKEN_COOKIE } from '@/lib/api';

const MAX_AGE_SECONDS = 60 * 60 * 8;

/**
 * The session cookie is Secure only when the app is actually served over HTTPS
 * (directly or behind a TLS-terminating proxy). `next start` runs with
 * NODE_ENV=production but over plain http in local/CI runs: forcing Secure there
 * makes the browser drop the cookie and every login silently fails.
 */
async function cookieOptions() {
  const forwarded = (await headers()).get('x-forwarded-proto') ?? '';
  const secure = process.env.SESSION_COOKIE_SECURE === 'true' || forwarded.split(',')[0]?.trim() === 'https';
  return {
    httpOnly: true,
    sameSite: 'lax' as const,
    path: '/',
    secure,
    maxAge: MAX_AGE_SECONDS
  };
}

export interface LoginState {
  error?: string;
  /** Password accepted, second factor still missing: the form switches to the code step. */
  mfaChallenge?: string;
}

/** Login via POST /auth/login; the JWT lives in an httpOnly cookie, never in JS. */
export async function login(_previous: LoginState | null, formData: FormData): Promise<LoginState> {
  const email = String(formData.get('email') ?? '').trim().toLowerCase();
  const password = String(formData.get('password') ?? '');
  if (!email || !password) return { error: 'Email e password sono obbligatorie.' };

  const res = await apiFetch<LoginResponse>('/auth/login', {
    method: 'POST',
    body: JSON.stringify({ email, password })
  });

  // Nest answers 201 for a POST unless the route overrides the code: accept any 2xx.
  if (res.status >= 300) {
    if (res.status === 403 && (res.data as { code?: string } | undefined)?.code === 'ACCOUNT_DISABLED') {
      return { error: 'Account disattivato: contattare un amministratore della struttura.' };
    }
    return { error: 'Credenziali non valide.' };
  }

  // Second factor active: no token yet, show the code step (NFR-02).
  if (res.data?.mfaRequired && res.data.challenge) {
    return { mfaChallenge: res.data.challenge };
  }
  if (!res.data?.token) return { error: 'Credenziali non valide.' };

  (await cookies()).set(TOKEN_COOKIE, res.data.token, await cookieOptions());
  redirect('/rooms');
}

/** Completes the second-factor step and only then issues the session cookie. */
export async function verifyMfaLogin(_previous: LoginState | null, formData: FormData): Promise<LoginState> {
  const challenge = String(formData.get('challenge') ?? '');
  const code = String(formData.get('code') ?? '').replace(/\s/g, '');
  if (!challenge || !code) return { error: 'Inserisci il codice a 6 cifre.', mfaChallenge: challenge };

  const res = await apiFetch<LoginResponse>('/auth/mfa/verify', {
    method: 'POST',
    body: JSON.stringify({ challenge, code })
  });
  if (res.status >= 300 || !res.data?.token) {
    const code = (res.data as { code?: string } | undefined)?.code;
    return {
      error: code === 'MFA_CHALLENGE_INVALID' ? 'Codice scaduto: ripeti l’accesso.' : 'Codice non valido.',
      mfaChallenge: challenge
    };
  }

  (await cookies()).set(TOKEN_COOKIE, res.data.token, await cookieOptions());
  redirect('/rooms');
}

export async function logout(): Promise<void> {
  // Revoke the server-side session first (FR-25-02); a local logout always proceeds.
  try {
    await apiFetch('/auth/logout', { method: 'POST' });
  } catch {
    // A network failure must not trap the operator in a session they want to close.
  }
  (await cookies()).delete(TOKEN_COOKIE);
  redirect('/');
}

/** Exposed for diagnostics in the login form: which API the server is calling. */
export async function apiBaseUrl(): Promise<string> {
  return API_URL;
}

export async function createRoom(formData: FormData): Promise<void> {
  const name = String(formData.get('name') ?? '').trim();
  const amount = Number(formData.get('amount') ?? '0');
  if (!name || !Number.isFinite(amount) || amount <= 0) {
    redirect('/rooms?error=invalid');
  }

  await apiFetch('/rooms', {
    method: 'POST',
    body: JSON.stringify({ name, baseRate: { amount: Math.round(amount * 100), currency: 'EUR' } })
  });
  revalidatePath('/rooms');
}

export async function updateCleaning(formData: FormData): Promise<void> {
  const id = String(formData.get('id') ?? '');
  const to = String(formData.get('to') ?? '');
  const reason = String(formData.get('reason') ?? '').trim();
  if (!id || !to || !reason) redirect('/rooms?error=invalid');

  const res = await apiFetch(`/rooms/${encodeURIComponent(id)}/cleaning`, {
    method: 'PATCH',
    body: JSON.stringify({ to, reason })
  });
  revalidatePath('/rooms');
  if (res.status >= 400) redirect('/rooms?error=transition');
}

export async function createReservation(formData: FormData): Promise<void> {
  const roomId = String(formData.get('roomId') ?? '');
  const checkIn = String(formData.get('checkIn') ?? '');
  const checkOut = String(formData.get('checkOut') ?? '');
  const guestName = String(formData.get('guestName') ?? '').trim();
  const guestEmail = String(formData.get('guestEmail') ?? '').trim();
  if (!roomId || !checkIn || !checkOut || !guestName || checkOut <= checkIn) {
    redirect('/reservations?error=invalid');
  }

  const res = await apiFetch<{ code?: string }>('/reservations', {
    method: 'POST',
    body: JSON.stringify({ roomId, checkIn, checkOut, guestName, guestEmail: guestEmail || undefined })
  });
  revalidatePath('/reservations');
  if (res.status !== 201) {
    const error =
      res.data?.code === 'STAY_RESTRICTED'
        ? 'restricted'
        : res.status === 409
          ? 'conflict'
          : 'invalid';
    redirect('/reservations?error=' + error);
  }
}

export async function updateReservationState(formData: FormData): Promise<void> {
  const id = String(formData.get('id') ?? '');
  const to = String(formData.get('to') ?? '');
  const reason = String(formData.get('reason') ?? '').trim();
  if (!id || !to) redirect('/reservations?error=invalid');

  await apiFetch(`/reservations/${encodeURIComponent(id)}/state`, {
    method: 'PATCH',
    body: JSON.stringify({ to, reason: reason || `state change to ${to}` })
  });
  revalidatePath('/reservations');
}

export async function openStay(formData: FormData): Promise<void> {
  const reservationId = String(formData.get('reservationId') ?? '');
  if (!reservationId) redirect('/stays?error=invalid');

  const res = await apiFetch('/stays', {
    method: 'POST',
    body: JSON.stringify({ reservationId })
  });
  revalidatePath('/stays');
  if (res.status >= 400) redirect('/stays?error=open');
}

export async function updateStayState(formData: FormData): Promise<void> {
  const id = String(formData.get('id') ?? '');
  const to = String(formData.get('to') ?? '');
  const reason = String(formData.get('reason') ?? '').trim();
  if (!id || !to || !reason) redirect('/stays?error=invalid');

  const res = await apiFetch(`/stays/${encodeURIComponent(id)}/state`, {
    method: 'PATCH',
    body: JSON.stringify({ to, reason })
  });
  revalidatePath('/stays');
  if (res.status >= 400) redirect('/stays?error=transition');
}

export async function createRatePlan(formData: FormData): Promise<void> {
  const name = String(formData.get('name') ?? '').trim();
  const roomId = String(formData.get('roomId') ?? '').trim();
  const validFrom = String(formData.get('validFrom') ?? '').trim();
  const validTo = String(formData.get('validTo') ?? '').trim();
  const priority = Number(formData.get('priority') ?? '0');
  const basePlanId = String(formData.get('derivationBasePlanId') ?? '').trim();
  const derivationKind = String(formData.get('derivationKind') ?? '').trim();
  const derivationRaw = Number(formData.get('derivationValue') ?? '0');
  const rounding = String(formData.get('rounding') ?? 'none').trim();

  if (!name || !validFrom || !validTo || validTo < validFrom) {
    redirect('/rates?error=invalid');
  }

  const derived = basePlanId !== '';
  let payload: Record<string, unknown>;
  if (derived) {
    if (!['fixed', 'percent'].includes(derivationKind) || !Number.isFinite(derivationRaw) || derivationRaw === 0) {
      redirect('/rates?error=invalid');
    }
    payload = {
      name,
      roomId: roomId || null,
      derivation: {
        basePlanId,
        kind: derivationKind,
        value: derivationKind === 'fixed' ? Math.round(derivationRaw * 100) : Math.round(derivationRaw),
        rounding: ['none', 'up', 'down', 'nearest'].includes(rounding) ? rounding : 'none'
      },
      validFrom,
      validTo,
      priority: Number.isFinite(priority) ? priority : 0
    };
  } else {
    const amount = Number(formData.get('amount') ?? '0');
    if (!amount || amount <= 0) redirect('/rates?error=invalid');
    payload = {
      name,
      roomId: roomId || null,
      amount: { amount: Math.round(amount * 100), currency: 'EUR' },
      validFrom,
      validTo,
      priority: Number.isFinite(priority) ? priority : 0
    };
  }

  const res = await apiFetch('/rates', {
    method: 'POST',
    body: JSON.stringify(payload)
  });
  revalidatePath('/rates');
  if (res.status > 299) redirect('/rates?error=invalid');
}

export async function deactivateRate(formData: FormData): Promise<void> {
  const id = String(formData.get('id') ?? '');
  const reason = String(formData.get('reason') ?? '').trim();
  if (!id || !reason) redirect('/rates?error=invalid');

  const res = await apiFetch(`/rates/${encodeURIComponent(id)}/deactivate`, {
    method: 'POST',
    body: JSON.stringify({ reason })
  });
  revalidatePath('/rates');
  if (res.status > 299) redirect('/rates?error=invalid');
}

export async function createBlock(formData: FormData): Promise<void> {
  const roomId = String(formData.get('roomId') ?? '');
  const from = String(formData.get('from') ?? '').trim();
  const to = String(formData.get('to') ?? '').trim();
  const reason = String(formData.get('reason') ?? '').trim();
  if (!roomId || !from || !to || to <= from || !reason) redirect('/planning?error=invalid');

  const res = await apiFetch('/planning/blocks', {
    method: 'POST',
    body: JSON.stringify({ roomId, from, to, reason })
  });
  revalidatePath('/planning');
  if (res.status > 299) redirect(`/planning?error=${res.status === 409 ? 'conflict' : 'invalid'}`);
}

export async function releaseBlock(formData: FormData): Promise<void> {
  const id = String(formData.get('id') ?? '');
  const reason = String(formData.get('reason') ?? '').trim();
  if (!id || !reason) redirect('/planning?error=invalid');

  const res = await apiFetch(`/planning/blocks/${encodeURIComponent(id)}/release`, {
    method: 'POST',
    body: JSON.stringify({ reason })
  });
  revalidatePath('/planning');
  if (res.status > 299) redirect('/planning?error=invalid');
}

export async function openFolio(formData: FormData): Promise<void> {
  const stayId = String(formData.get('stayId') ?? '');
  if (!stayId) redirect('/cashiering?error=invalid');

  const res = await apiFetch('/folios', { method: 'POST', body: JSON.stringify({ stayId }) });
  revalidatePath('/cashiering');
  if (res.status > 299) redirect('/cashiering?error=invalid');
}

export async function postFolioMovement(formData: FormData): Promise<void> {
  const folioId = String(formData.get('folioId') ?? '');
  const description = String(formData.get('description') ?? '').trim();
  const amount = Number(formData.get('amount') ?? '0');
  const type = String(formData.get('type') ?? 'payment') === 'charge' ? 'charge' : 'payment';
  if (!folioId || !description || !Number.isFinite(amount) || amount <= 0) redirect('/cashiering?error=invalid');

  const res = await apiFetch(`/folios/${encodeURIComponent(folioId)}/movements`, {
    method: 'POST',
    body: JSON.stringify({ type, description, amount: { amount: Math.round(amount * 100), currency: 'EUR' } })
  });
  revalidatePath('/cashiering');
  if (res.status > 299) redirect('/cashiering?error=invalid');
}

export async function closeFolio(formData: FormData): Promise<void> {
  const folioId = String(formData.get('folioId') ?? '');
  const reason = String(formData.get('reason') ?? '').trim();
  if (!folioId || !reason) redirect('/cashiering?error=invalid');

  const res = await apiFetch(`/folios/${encodeURIComponent(folioId)}/close`, {
    method: 'POST',
    body: JSON.stringify({ reason })
  });
  revalidatePath('/cashiering');
  if (res.status > 299) redirect('/cashiering?error=balance');
}

export async function createTask(formData: FormData): Promise<void> {
  const roomId = String(formData.get('roomId') ?? '');
  const type = String(formData.get('type') ?? 'cleaning');
  const title = String(formData.get('title') ?? '').trim();
  const notes = String(formData.get('notes') ?? '').trim();
  if (!roomId || !title) redirect('/housekeeping?error=invalid');

  const res = await apiFetch('/tasks', {
    method: 'POST',
    body: JSON.stringify({ roomId, type, title, ...(notes ? { notes } : {}) })
  });
  revalidatePath('/housekeeping');
  if (res.status > 299) redirect('/housekeeping?error=invalid');
}

export async function assignTaskToMe(formData: FormData): Promise<void> {
  const id = String(formData.get('id') ?? '');
  if (!id) redirect('/housekeeping?error=invalid');

  const me = await apiFetch<{ user: { id: string } }>('/me');
  if (me.status !== 200) redirect('/housekeeping?error=invalid');

  const res = await apiFetch(`/tasks/${encodeURIComponent(id)}/assign`, {
    method: 'POST',
    body: JSON.stringify({ userId: me.data.user.id })
  });
  revalidatePath('/housekeeping');
  if (res.status > 299) redirect('/housekeeping?error=invalid');
}

export async function completeTask(formData: FormData): Promise<void> {
  const id = String(formData.get('id') ?? '');
  const notes = String(formData.get('notes') ?? '').trim();
  if (!id) redirect('/housekeeping?error=invalid');

  const res = await apiFetch(`/tasks/${encodeURIComponent(id)}/complete`, {
    method: 'POST',
    body: JSON.stringify(notes ? { notes } : {})
  });
  revalidatePath('/housekeeping');
  if (res.status > 299) redirect('/housekeeping?error=invalid');
}

export async function createTicket(formData: FormData): Promise<void> {
  const roomId = String(formData.get('roomId') ?? '').trim();
  const title = String(formData.get('title') ?? '').trim();
  const description = String(formData.get('description') ?? '').trim();
  const priority = Number(formData.get('priority') ?? '2');
  if (!title || !description) redirect('/housekeeping?error=invalid');

  const res = await apiFetch('/maintenance', {
    method: 'POST',
    body: JSON.stringify({ title, description, priority, ...(roomId ? { roomId } : {}) })
  });
  revalidatePath('/housekeeping');
  if (res.status > 299) redirect('/housekeeping?error=invalid');
}

export async function resolveTicket(formData: FormData): Promise<void> {
  const id = String(formData.get('id') ?? '');
  const resolution = String(formData.get('resolution') ?? '').trim();
  if (!id || !resolution) redirect('/housekeeping?error=invalid');

  const res = await apiFetch(`/maintenance/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body: JSON.stringify({ state: 'resolved', resolution })
  });
  revalidatePath('/housekeeping');
  if (res.status > 299) redirect('/housekeeping?error=invalid');
}

export interface GoogleFeedState {
  error?: string;
  ok?: boolean;
  pricesPath?: string;
  metadataPath?: string;
}

export async function createGoogleFeed(_previous: GoogleFeedState | null, formData: FormData): Promise<GoogleFeedState> {
  const propertyId = String(formData.get('propertyId') ?? '').trim();
  const label = String(formData.get('label') ?? '').trim();
  const res = await apiFetch<{ pricesPath: string; metadataPath: string }>('/google/feeds', {
    method: 'POST',
    body: JSON.stringify({ propertyId, label })
  });
  if (res.status > 299) {
    const code = (res.data as { code?: string } | undefined)?.code;
    return { error: code === 'GOOGLE_FEED_EXISTS' ? 'Esiste già un feed per questo Hotel ID.' : 'Hotel ID o dati non validi.' };
  }
  revalidatePath('/google');
  return {
    pricesPath: `${API_URL}${res.data.pricesPath}`,
    metadataPath: `${API_URL}${res.data.metadataPath}`
  };
}

export async function removeGoogleFeed(_previous: GoogleFeedState | null, formData: FormData): Promise<GoogleFeedState> {
  const feedId = String(formData.get('feedId') ?? '');
  const res = await apiFetch(`/google/feeds/${feedId}`, { method: 'DELETE' });
  if (res.status > 299) return { error: 'Eliminazione non riuscita.' };
  revalidatePath('/google');
  return { ok: true };
}

export interface IcalActionState {
  error?: string;
  ok?: boolean;
  message?: string;
  exportPath?: string;
  roomName?: string;
}

export async function createIcalExport(_previous: IcalActionState | null, formData: FormData): Promise<IcalActionState> {
  const roomId = String(formData.get('roomId') ?? '');
  const label = String(formData.get('label') ?? '').trim();
  const res = await apiFetch<{ url: string; roomName: string }>('/ical/feeds/export', { method: 'POST', body: JSON.stringify({ roomId, label }) });
  if (res.status > 299) return { error: 'Creazione non riuscita.' };
  revalidatePath('/ical');
  // Absolute, because the operator pastes this into an OTA: a relative path is useless there.
  return { exportPath: `${API_URL}${res.data.url}`, roomName: res.data.roomName };
}

export async function createIcalImport(_previous: IcalActionState | null, formData: FormData): Promise<IcalActionState> {
  const roomId = String(formData.get('roomId') ?? '');
  const url = String(formData.get('url') ?? '').trim();
  const label = String(formData.get('label') ?? '').trim();
  const res = await apiFetch('/ical/feeds/import', { method: 'POST', body: JSON.stringify({ roomId, url, label }) });
  if (res.status > 299) {
    const code = (res.data as { code?: string } | undefined)?.code;
    return { error: code === 'ICAL_TARGET_BLOCKED' ? 'L’URL punta a un indirizzo interno e non è ammesso.' : 'URL o camera non validi.' };
  }
  revalidatePath('/ical');
  return { ok: true };
}

export async function syncIcal(_previous: IcalActionState | null, formData: FormData): Promise<IcalActionState> {
  const feedId = String(formData.get('feedId') ?? '');
  const res = await apiFetch<{ status: string; created: number; updated: number; removed: number; error: string | null }>(`/ical/feeds/${feedId}/sync`, { method: 'POST' });
  revalidatePath('/ical');
  if (res.status > 299) return { error: 'Sincronizzazione non riuscita.' };
  if (res.data.status === 'error') return { error: res.data.error ?? 'Feed non raggiungibile.' };
  return { ok: true, message: `+${res.data.created} / ~${res.data.updated} / -${res.data.removed}` };
}

export async function removeIcal(_previous: IcalActionState | null, formData: FormData): Promise<IcalActionState> {
  const feedId = String(formData.get('feedId') ?? '');
  const res = await apiFetch(`/ical/feeds/${feedId}`, { method: 'DELETE' });
  if (res.status > 299) return { error: 'Eliminazione non riuscita.' };
  revalidatePath('/ical');
  return { ok: true };
}

export interface MfaSetupState {
  secret?: string;
  otpauthUri?: string;
  recoveryCodes?: string[];
  error?: string;
  ok?: boolean;
}

/** Starts TOTP enrolment for the signed-in user (FR-25-02): returns the secret once. */
export async function mfaSetup(): Promise<MfaSetupState> {
  const res = await apiFetch<{ secret: string; otpauthUri: string }>('/auth/mfa/setup', { method: 'POST' });
  if (res.status > 299) return { error: 'Impossibile avviare la configurazione.' };
  return { secret: res.data.secret, otpauthUri: res.data.otpauthUri };
}

export async function mfaEnable(_previous: MfaSetupState | null, formData: FormData): Promise<MfaSetupState> {
  const code = String(formData.get('code') ?? '').replace(/\s/g, '');
  const res = await apiFetch<{ recoveryCodes: string[] }>('/auth/mfa/enable', { method: 'POST', body: JSON.stringify({ code }) });
  if (res.status > 299) return { error: 'Codice non valido: controlla l’ora dell’app authenticator e riprova.' };
  revalidatePath('/security');
  return { recoveryCodes: res.data.recoveryCodes, ok: true };
}

export async function mfaDisable(_previous: MfaSetupState | null, formData: FormData): Promise<MfaSetupState> {
  const password = String(formData.get('password') ?? '');
  if (!password) return { error: 'La password è obbligatoria per disattivare.' };
  const res = await apiFetch('/auth/mfa', { method: 'DELETE', body: JSON.stringify({ password }) });
  if (res.status > 299) return { error: 'Password non corretta.' };
  revalidatePath('/security');
  return { ok: true };
}

export async function createOrganization(formData: FormData): Promise<void> {
  const name = String(formData.get('name') ?? '').trim();
  if (!name) redirect('/organization?error=invalid');
  const res = await apiFetch('/organizations', { method: 'POST', body: JSON.stringify({ name }) });
  if (res.status > 299) redirect('/organization?error=exists');
  revalidatePath('/organization');
  redirect('/organization?created=1');
}

export async function issueConsentCode(): Promise<void> {
  const res = await apiFetch<{ code: string }>('/organizations/consent-code', { method: 'POST' });
  if (res.status > 299) redirect('/organization?error=code');
  redirect(`/organization?code=${encodeURIComponent(res.data.code)}`);
}

export async function grantProperty(formData: FormData): Promise<void> {
  const organizationId = String(formData.get('organizationId') ?? '');
  const slug = String(formData.get('slug') ?? '').trim();
  const consentCode = String(formData.get('consentCode') ?? '').trim();
  if (!organizationId || !slug || !consentCode) redirect('/organization?error=invalid');

  const res = await apiFetch(`/organizations/${organizationId}/grants`, {
    method: 'POST',
    body: JSON.stringify({ slug, consentCode })
  });
  if (res.status === 409) redirect('/organization?error=consent');
  if (res.status > 299) redirect('/organization?error=grant');
  revalidatePath('/organization');
  redirect('/organization?granted=1');
}

export async function revokePropertyGrant(formData: FormData): Promise<void> {
  const organizationId = String(formData.get('organizationId') ?? '');
  const tenantId = String(formData.get('tenantId') ?? '');
  if (!organizationId || !tenantId) redirect('/organization?error=invalid');
  const res = await apiFetch(`/organizations/${organizationId}/grants/${tenantId}`, { method: 'DELETE' });
  if (res.status > 299) redirect('/organization?error=revoke');
  revalidatePath('/organization');
  redirect('/organization?revoked=1');
}

export async function generateAiDraft(formData: FormData): Promise<void> {
  const reservationId = String(formData.get('reservationId') ?? '');
  const intent = String(formData.get('intent') ?? 'general');
  if (!reservationId) redirect('/messages?error=invalid');

  await apiFetch(`/ai/reservations/${reservationId}/draft`, {
    method: 'POST',
    body: JSON.stringify({ intent })
  });
  revalidatePath('/messages');
  redirect('/messages?ai=1');
}

export async function sendGuestMessage(formData: FormData): Promise<void> {
  const reservationId = String(formData.get('reservationId') ?? '');
  const subject = String(formData.get('subject') ?? '').trim();
  const body = String(formData.get('body') ?? '').trim();
  if (!reservationId || !body) redirect('/messages?error=invalid');

  await apiFetch(`/messages/reservations/${reservationId}`, {
    method: 'POST',
    body: JSON.stringify({ subject: subject || undefined, body })
  });
  revalidatePath('/messages');
  redirect('/messages?sent=1');
}

export async function resolveRequest(formData: FormData): Promise<void> {
  const id = String(formData.get('id') ?? '');
  const status = String(formData.get('status') ?? 'done');
  if (!id) redirect('/stays?error=invalid');

  await apiFetch(`/requests/${id}`, { method: 'PATCH', body: JSON.stringify({ status }) });
  revalidatePath('/stays');
  redirect('/stays');
}

export async function createGuest(formData: FormData): Promise<void> {
  const firstName = String(formData.get('firstName') ?? '').trim();
  const lastName = String(formData.get('lastName') ?? '').trim();
  const email = String(formData.get('email') ?? '').trim();
  const phone = String(formData.get('phone') ?? '').trim();
  if (!firstName || !lastName) redirect('/guests?error=invalid');

  const res = await apiFetch('/guests', {
    method: 'POST',
    body: JSON.stringify({ firstName, lastName, email: email || undefined, phone: phone || undefined })
  });
  revalidatePath('/guests');
  if (res.status > 299) redirect('/guests?error=duplicate');
  redirect('/guests');
}

export async function setGuestConsent(formData: FormData): Promise<void> {
  const id = String(formData.get('id') ?? '');
  const granted = String(formData.get('granted') ?? 'false') === 'true';
  if (!id) redirect('/guests?error=invalid');

  await apiFetch(`/guests/${id}/consent`, { method: 'PATCH', body: JSON.stringify({ granted, source: 'reception' }) });
  revalidatePath('/guests');
  redirect('/guests');
}

export async function anonymiseGuest(formData: FormData): Promise<void> {
  const id = String(formData.get('id') ?? '');
  if (!id) redirect('/guests?error=invalid');

  await apiFetch(`/guests/${id}`, { method: 'DELETE' });
  revalidatePath('/guests');
  redirect('/guests');
}

export async function pushChannels(formData: FormData): Promise<void> {
  const from = String(formData.get('from') ?? '').trim();
  const to = String(formData.get('to') ?? '').trim();
  if (!from || !to || to <= from) redirect('/planning?error=invalid');

  const res = await apiFetch<{ pushed: number; accepted: number }>('/channels/push', {
    method: 'POST',
    body: JSON.stringify({ from, to })
  });
  revalidatePath('/planning');
  if (res.status > 299) redirect('/planning?error=channel');
  redirect(`/planning?pushed=${res.data.pushed}&accepted=${res.data.accepted}`);
}

export async function runClose(formData: FormData): Promise<void> {
  const businessDate = String(formData.get('businessDate') ?? '').trim();
  await apiFetch('/close', {
    method: 'POST',
    body: JSON.stringify(businessDate ? { businessDate } : {})
  });
  revalidatePath('/close');
}

/** Group block (T3.7): a contract that removes the selected rooms from sale. */
export async function createGroupBlock(formData: FormData): Promise<void> {
  const name = String(formData.get("name") ?? "").trim();
  const checkIn = String(formData.get("checkIn") ?? "").trim();
  const checkOut = String(formData.get("checkOut") ?? "").trim();
  const cutoffDate = String(formData.get("cutoffDate") ?? "").trim();
  const roomIds = formData.getAll("roomIds").map(String).filter(Boolean);
  const rate = Number(formData.get("rate") ?? "0");
  const companyName = String(formData.get("companyName") ?? "").trim();
  if (!name || !checkIn || !checkOut || checkOut <= checkIn || roomIds.length === 0) {
    redirect("/groups?error=invalid");
  }

  const res = await apiFetch("/groups", {
    method: "POST",
    body: JSON.stringify({
      name,
      companyName: companyName || undefined,
      checkIn,
      checkOut,
      cutoffDate: cutoffDate || undefined,
      roomIds,
      currency: "EUR",
      rate: Number.isFinite(rate) && rate > 0 ? { amount: Math.round(rate), currency: "EUR" } : null
    })
  });
  revalidatePath("/groups");
  if (res.status > 299) redirect(`/groups?error=${res.status === 409 ? "conflict" : "invalid"}`);
}

/** Pick one room up from the block: creates a confirmed reservation at contract terms. */
export async function pickupGroupRoom(formData: FormData): Promise<void> {
  const id = String(formData.get("id") ?? "");
  const roomId = String(formData.get("roomId") ?? "");
  const guestName = String(formData.get("guestName") ?? "").trim();
  const guestEmail = String(formData.get("guestEmail") ?? "").trim();
  if (!id || !roomId || !guestName) redirect("/groups?error=invalid");

  const res = await apiFetch(`/groups/${encodeURIComponent(id)}/pickup`, {
    method: "POST",
    body: JSON.stringify({ roomId, checkIn: formData.get("from"), checkOut: formData.get("to"), guestName, guestEmail: guestEmail || undefined })
  });
  revalidatePath("/groups");
  revalidatePath("/reservations");
  if (res.status > 299) redirect("/groups?error=conflict");
}

/** Release every night still held by the block (residual release / cutoff). */
export async function releaseGroupBlock(formData: FormData): Promise<void> {
  const id = String(formData.get("id") ?? "");
  if (!id) redirect("/groups?error=invalid");

  const res = await apiFetch(`/groups/${encodeURIComponent(id)}/release`, {
    method: "POST",
    body: JSON.stringify({ reason: "rilascio residuo da UI" })
  });
  revalidatePath("/groups");
  if (res.status > 299) redirect("/groups?error=conflict");
}

/** Assisted RMS (T3.8): generate read-only price recommendations for a window. */
export async function generateRevenueSuggestions(formData: FormData): Promise<void> {
  const from = String(formData.get("from") ?? "").trim();
  const to = String(formData.get("to") ?? "").trim();
  if (!from || !to || to <= from) redirect("/revenue?error=invalid");

  const res = await apiFetch("/revenue/suggestions", {
    method: "POST",
    body: JSON.stringify({ from, to })
  });
  revalidatePath("/revenue");
  if (res.status > 299) redirect("/revenue?error=invalid");
  redirect(`/revenue?from=${from}&to=${to}`);
}

/** Dismiss a suggestion. There is no apply action: rates are never written from here. */
export async function dismissRevenueSuggestion(formData: FormData): Promise<void> {
  const id = String(formData.get("id") ?? "");
  const from = String(formData.get("from") ?? "").trim();
  const to = String(formData.get("to") ?? "").trim();
  if (!id) redirect("/revenue?error=invalid");

  const res = await apiFetch(`/revenue/suggestions/${encodeURIComponent(id)}/dismiss`, { method: "PATCH", body: "{}" });
  revalidatePath("/revenue");
  if (res.status > 299) redirect("/revenue?error=invalid");
  redirect(from && to ? `/revenue?from=${from}&to=${to}` : "/revenue");
}

/** FR-07-04: generate minimum-stay advice. Nothing is applied to restrictions. */
export async function generateRestrictionSuggestions(formData: FormData): Promise<void> {
  const from = String(formData.get("from") ?? "").trim();
  const to = String(formData.get("to") ?? "").trim();
  if (!from || !to || to <= from) redirect("/revenue?error=invalid");

  const res = await apiFetch("/revenue/restriction-suggestions", {
    method: "POST",
    body: JSON.stringify({ from, to })
  });
  revalidatePath("/revenue");
  if (res.status > 299) redirect("/revenue?error=invalid");
  redirect(`/revenue?from=${from}&to=${to}`);
}

/** Dismiss a minimum-stay suggestion. Restrictions themselves are untouched. */
export async function dismissRestrictionSuggestion(formData: FormData): Promise<void> {
  const id = String(formData.get("id") ?? "");
  const from = String(formData.get("from") ?? "").trim();
  const to = String(formData.get("to") ?? "").trim();
  if (!id) redirect("/revenue?error=invalid");

  const res = await apiFetch(`/revenue/restriction-suggestions/${encodeURIComponent(id)}/dismiss`, {
    method: "PATCH",
    body: "{}"
  });
  revalidatePath("/revenue");
  if (res.status > 299) redirect("/revenue?error=invalid");
  redirect(from && to ? `/revenue?from=${from}&to=${to}` : "/revenue");
}

/** Automation (T4.1): create a task-only rule. */
export async function createAutomationRule(formData: FormData): Promise<void> {
  const name = String(formData.get("name") ?? "").trim();
  const triggerKind = String(formData.get("triggerKind") ?? "event").trim() || "event";
  const eventType = String(formData.get("eventType") ?? "").trim();
  const anchor = String(formData.get("anchor") ?? "").trim();
  const offsetRaw = String(formData.get("offsetDays") ?? "").trim();
  const taskType = String(formData.get("taskType") ?? "").trim();
  const title = String(formData.get("title") ?? "").trim();
  if (!name || !taskType || !title) redirect("/automation?error=invalid");

  // FR-23-09: optional daily action budget (empty = unlimited, 1..1000 actions/day).
  const budgetRaw = String(formData.get("maxRunsPerDay") ?? "").trim();
  let budget: Record<string, number> = {};
  if (budgetRaw !== "") {
    const maxRunsPerDay = Number(budgetRaw);
    if (!Number.isInteger(maxRunsPerDay) || maxRunsPerDay < 1 || maxRunsPerDay > 1000) redirect("/automation?error=invalid");
    budget = { maxRunsPerDay };
  }

  // FR-23-03: 'event' needs an outbox event, 'date_relative' needs anchor + offsetDays.
  let body: Record<string, unknown>;
  if (triggerKind === "date_relative") {
    const offsetDays = Number(offsetRaw);
    if (!anchor || offsetRaw === "" || !Number.isInteger(offsetDays)) redirect("/automation?error=invalid");
    body = { name, triggerKind, anchor, offsetDays, taskType, title, ...budget };
  } else {
    if (!eventType) redirect("/automation?error=invalid");
    body = { name, triggerKind: "event", eventType, taskType, title, ...budget };
  }

  const res = await apiFetch("/automation/rules", {
    method: "POST",
    body: JSON.stringify(body)
  });
  revalidatePath("/automation");
  if (res.status > 299) redirect("/automation?error=invalid");
}

/** Enable or disable a rule without deleting its history. */
export async function toggleAutomationRule(formData: FormData): Promise<void> {
  const id = String(formData.get("id") ?? "");
  const enabled = String(formData.get("enabled") ?? "") === "true";
  if (!id) redirect("/automation?error=invalid");

  const res = await apiFetch(`/automation/rules/${encodeURIComponent(id)}`, {
    method: "PATCH",
    body: JSON.stringify({ enabled })
  });
  revalidatePath("/automation");
  if (res.status > 299) redirect("/automation?error=invalid");
}

/** Tenant kill switch: when paused, no new execution starts. */
export async function toggleAutomationPause(formData: FormData): Promise<void> {
  const paused = String(formData.get("paused") ?? "") === "true";
  const res = await apiFetch("/automation/settings", {
    method: "PATCH",
    body: JSON.stringify({ paused })
  });
  revalidatePath("/automation");
  if (res.status > 299) redirect("/automation?error=invalid");
}

/** Retry a failed/dead automation run from its checkpoint (FR-23-08). */
export async function retryAutomationRun(formData: FormData): Promise<void> {
  const id = String(formData.get("id") ?? "");
  if (!id) redirect("/automation?error=invalid");
  const res = await apiFetch(`/automation/runs/${encodeURIComponent(id)}/retry`, { method: "POST", body: "{}" });
  revalidatePath("/automation");
  if (res.status > 299) redirect("/automation?error=conflict");
}

/** Drain pending outbox events through the enabled rules (deterministic batch). */
export async function runAutomationDispatch(): Promise<void> {
  const res = await apiFetch("/automation/dispatch", { method: "POST", body: "{}" });
  revalidatePath("/automation");
  if (res.status > 299) redirect("/automation?error=conflict");
}

// ── Integrations (T4.2, FR-25-04/05/06) ───────────────────────

const FLASH_MAX_AGE = 300;

/** New secrets are flashed in an httpOnly cookie, never in the URL or server log. */
async function setFlash(name: string, value: string): Promise<void> {
  (await cookies()).set(name, value, { httpOnly: true, sameSite: 'lax', path: '/', maxAge: FLASH_MAX_AGE });
}

export async function createApiKeyAction(formData: FormData): Promise<void> {
  const name = String(formData.get('name') ?? '').trim();
  const scopes = formData.getAll('scopes').map(String);
  if (!name || scopes.length === 0) redirect('/integrations?error=invalid');

  const res = await apiFetch<{ key: string }>('/integrations/api-keys', {
    method: 'POST',
    body: JSON.stringify({ name, scopes })
  });
  if (res.status >= 300) redirect('/integrations?error=invalid');
  await setFlash('resmart_new_api_key', res.data.key);
  revalidatePath('/integrations');
  redirect('/integrations?created=key');
}

export async function revokeApiKeyAction(formData: FormData): Promise<void> {
  const id = String(formData.get('id') ?? '');
  if (!id) redirect('/integrations?error=invalid');
  await apiFetch(`/integrations/api-keys/${encodeURIComponent(id)}/revoke`, { method: 'POST', body: JSON.stringify({}) });
  revalidatePath('/integrations');
}

export async function createWebhookEndpointAction(formData: FormData): Promise<void> {
  const url = String(formData.get('url') ?? '').trim();
  const description = String(formData.get('description') ?? '').trim();
  const events = formData.getAll('events').map(String);
  if (!url || events.length === 0) redirect('/integrations?error=invalid');

  const res = await apiFetch<{ id: string }>('/integrations/webhooks', {
    method: 'POST',
    body: JSON.stringify({ url, description: description || undefined, events })
  });
  if (res.status >= 300) redirect('/integrations?error=endpoint');

  // Show the signing secret once, immediately after registration.
  const secret = await apiFetch<{ secret: string }>(`/integrations/webhooks/${res.data.id}/secret`);
  if (secret.status < 300) await setFlash('resmart_new_webhook_secret', secret.data.secret);
  revalidatePath('/integrations');
  redirect('/integrations?created=webhook');
}

export async function toggleWebhookEndpointAction(formData: FormData): Promise<void> {
  const id = String(formData.get('id') ?? '');
  const enabled = String(formData.get('enabled') ?? '') === 'true';
  if (!id) redirect('/integrations?error=invalid');
  await apiFetch(`/integrations/webhooks/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body: JSON.stringify({ enabled })
  });
  revalidatePath('/integrations');
}

export async function rotateWebhookSecretAction(formData: FormData): Promise<void> {
  const id = String(formData.get('id') ?? '');
  if (!id) redirect('/integrations?error=invalid');
  const res = await apiFetch<{ secret: string }>(`/integrations/webhooks/${encodeURIComponent(id)}/rotate-secret`, {
    method: 'POST',
    body: JSON.stringify({})
  });
  if (res.status >= 300) redirect('/integrations?error=invalid');
  await setFlash('resmart_new_webhook_secret', res.data.secret);
  revalidatePath('/integrations');
  redirect('/integrations?rotated=1');
}

export async function dispatchWebhooksAction(): Promise<void> {
  const res = await apiFetch('/integrations/webhooks/dispatch', { method: 'POST', body: JSON.stringify({}) });
  revalidatePath('/integrations');
  redirect(res.status >= 300 ? '/integrations?error=dispatch' : '/integrations?dispatched=1');
}

export async function retryWebhookDeliveryAction(formData: FormData): Promise<void> {
  const id = String(formData.get('id') ?? '');
  if (!id) redirect('/integrations?error=invalid');
  const res = await apiFetch(`/integrations/deliveries/${encodeURIComponent(id)}/retry`, {
    method: 'POST',
    body: JSON.stringify({})
  });
  revalidatePath('/integrations');
  if (res.status >= 300) redirect('/integrations?error=delivery');
}

export async function replayWebhookDeliveryAction(formData: FormData): Promise<void> {
  const id = String(formData.get('id') ?? '');
  if (!id) redirect('/integrations?error=invalid');
  const res = await apiFetch(`/integrations/deliveries/${encodeURIComponent(id)}/replay`, {
    method: 'POST',
    body: JSON.stringify({})
  });
  revalidatePath('/integrations');
  if (res.status >= 300) redirect('/integrations?error=replay');
}

// ── Stay restrictions (FR-06-03) ────────────────────────────────────────────

function integerOrNull(value: FormDataEntryValue | null): number | null {
  const raw = String(value ?? '').trim();
  if (!raw) return null;
  const parsed = Number(raw);
  return Number.isFinite(parsed) ? Math.trunc(parsed) : null;
}

export async function upsertRestriction(formData: FormData): Promise<void> {
  const stayDate = String(formData.get('stayDate') ?? '');
  const roomId = String(formData.get('roomId') ?? '');
  const channel = String(formData.get('channel') ?? 'all');
  if (!stayDate) redirect('/restrictions?error=invalid');

  const res = await apiFetch('/restrictions', {
    method: 'PUT',
    body: JSON.stringify({
      stayDate,
      roomId: roomId || null,
      channel,
      stopSell: formData.get('stopSell') === 'on',
      minStay: integerOrNull(formData.get('minStay')),
      maxStay: integerOrNull(formData.get('maxStay')),
      closedToArrival: formData.get('closedToArrival') === 'on',
      closedToDeparture: formData.get('closedToDeparture') === 'on',
      minAdvanceDays: integerOrNull(formData.get('minAdvanceDays')),
      maxAdvanceDays: integerOrNull(formData.get('maxAdvanceDays'))
    })
  });
  revalidatePath('/restrictions');
  if (res.status !== 200) redirect('/restrictions?error=' + (res.status === 422 ? 'invalid' : 'save'));
}

export async function removeRestriction(formData: FormData): Promise<void> {
  const id = String(formData.get('id') ?? '');
  const reason = String(formData.get('reason') ?? '').trim();
  if (!id || !reason) redirect('/restrictions?error=invalid');

  const res = await apiFetch(`/restrictions/${encodeURIComponent(id)}`, {
    method: 'DELETE',
    body: JSON.stringify({ reason })
  });
  revalidatePath('/restrictions');
  if (res.status !== 200) redirect('/restrictions?error=remove');
}

// ── Calendar batch editing (FR-06-06) ───────────────────────────────────────

/**
 * Apply a batch that the operator already previewed. The preview token is
 * mandatory: if the calendar moved in between, the API answers PREVIEW_STALE and
 * the operator is sent back to the comparison instead of writing a different
 * result than the one shown.
 */
export async function applyCalendarBatch(formData: FormData): Promise<void> {
  const fields = fieldsFromFormData(formData);
  const previewToken = String(formData.get('previewToken') ?? '');
  const reason = String(formData.get('reason') ?? '').trim();
  const back = `/calendar?${queryString(fields)}`;

  const built = buildBatchPayload(fields);
  if (!built.ok) redirect(`${back}&error=invalid`);
  if (!previewToken || !reason) redirect(`${back}&error=invalid`);

  const res = await apiFetch<{ code?: string; preview?: { price?: { nights: unknown[] }; restrictions?: { rows: unknown[] } } }>(
    '/calendar/apply',
    {
      method: 'POST',
      body: JSON.stringify({ ...built.body, previewToken, reason })
    }
  );

  revalidatePath('/calendar');
  if (res.status !== 200) {
    redirect(`${back}&error=${res.status === 409 && res.data?.code === 'PREVIEW_STALE' ? 'stale' : 'apply'}`);
  }
  const nights = res.data?.preview?.price?.nights?.length ?? 0;
  const rows = res.data?.preview?.restrictions?.rows?.length ?? 0;
  redirect(`${back}&applied=${nights + rows}`);
}

/**
 * Create a non-fiscal price adjustment (FR-06-04): occupancy supplement or
 * discount/promotion with explicit conditions. Validation lives in the API.
 */
export async function createRateAdjustment(formData: FormData): Promise<void> {
  const kind = String(formData.get('kind') ?? '').trim();
  const name = String(formData.get('name') ?? '').trim();
  const roomId = String(formData.get('roomId') ?? '').trim();
  const validFrom = String(formData.get('validFrom') ?? '').trim();
  const validTo = String(formData.get('validTo') ?? '').trim();
  const minNights = Number(formData.get('minNights') ?? '0');
  const includedOccupancy = Number(formData.get('includedOccupancy') ?? '0');
  const extraPerson = Number(formData.get('extraPerson') ?? '0');
  const percent = Number(formData.get('percent') ?? '0');
  const amount = Number(formData.get('amount') ?? '0');
  const maxOccupancy = Number(formData.get('maxOccupancy') ?? '0');

  if (!name || !validFrom || !validTo || validTo < validFrom) redirect('/rates?error=invalid');
  if (kind !== 'occupancy_supplement' && kind !== 'discount') redirect('/rates?error=invalid');

  const body: Record<string, unknown> = {
    kind,
    name,
    roomId: roomId || null,
    validFrom,
    validTo,
    minNights: Number.isFinite(minNights) && minNights > 0 ? minNights : null
  };
  if (kind === 'occupancy_supplement') {
    if (!Number.isFinite(includedOccupancy) || !Number.isFinite(extraPerson) || extraPerson <= 0) redirect('/rates?error=invalid');
    body.includedOccupancy = includedOccupancy;
    body.extraPerson = { amount: Math.round(extraPerson * 100), currency: 'EUR' };
    if (Number.isFinite(maxOccupancy) && maxOccupancy > 0) body.maxOccupancy = maxOccupancy;
  } else if (Number.isFinite(percent) && percent > 0) {
    body.percent = percent;
  } else if (Number.isFinite(amount) && amount > 0) {
    body.amount = { amount: Math.round(amount * 100), currency: 'EUR' };
  } else {
    redirect('/rates?error=invalid');
  }

  const res = await apiFetch('/rates/adjustments', { method: 'POST', body: JSON.stringify(body) });
  revalidatePath('/rates');
  if (res.status > 299) redirect('/rates?error=invalid');
}

export async function deactivateRateAdjustment(formData: FormData): Promise<void> {
  const id = String(formData.get('id') ?? '');
  const reason = String(formData.get('reason') ?? '').trim();
  if (!id || !reason) redirect('/rates?error=invalid');
  const res = await apiFetch('/rates/adjustments/' + encodeURIComponent(id) + '/deactivate', {
    method: 'POST',
    body: JSON.stringify({ reason })
  });
  revalidatePath('/rates');
  if (res.status > 299) redirect('/rates?error=invalid');
}

/**
 * Upselling from the reception desk (T3.6, FR-15-03/04): offers are catalogued
 * with an explicit price, an offer can be retired, and selling it posts one
 * charge on the in-house stay's open folio. The API enforces the invariants;
 * the UI only surfaces the resulting code.
 */
export async function createUpsellOffer(formData: FormData): Promise<void> {
  const name = String(formData.get('name') ?? '').trim();
  const description = String(formData.get('description') ?? '').trim();
  const price = Number(formData.get('price') ?? '0');
  if (!name || !Number.isFinite(price) || price <= 0) redirect('/upsells?error=invalid');

  const res = await apiFetch<{ code?: string }>('/upsells', {
    method: 'POST',
    body: JSON.stringify({
      name,
      price: { amount: Math.round(price * 100), currency: 'EUR' },
      ...(description ? { description } : {})
    })
  });
  revalidatePath('/upsells');
  if (res.status > 299) redirect(`/upsells?error=${res.data?.code === 'OFFER_EXISTS' ? 'exists' : 'invalid'}`);
}

export async function deactivateUpsellOffer(formData: FormData): Promise<void> {
  const id = String(formData.get('id') ?? '');
  if (!id) redirect('/upsells?error=invalid');

  const res = await apiFetch(`/upsells/${encodeURIComponent(id)}/deactivate`, { method: 'PATCH' });
  revalidatePath('/upsells');
  if (res.status > 299) redirect('/upsells?error=invalid');
}

export async function sellUpsell(formData: FormData): Promise<void> {
  const stayId = String(formData.get('stayId') ?? '');
  const offerId = String(formData.get('offerId') ?? '');
  if (!stayId || !offerId) redirect('/upsells?error=invalid');

  const res = await apiFetch<{ code?: string }>('/upsells/sell', {
    method: 'POST',
    body: JSON.stringify({ stayId, offerId })
  });
  revalidatePath('/upsells');
  revalidatePath('/cashiering');
  if (res.status > 299) {
    const code = res.data?.code;
    const mapped = code === 'OFFER_ALREADY_SOLD' ? 'sold' : code === 'FOLIO_REQUIRED' || code === 'FOLIO_CLOSED' ? 'folio' : 'invalid';
    redirect(`/upsells?error=${mapped}`);
  }
  redirect('/upsells?sold=1');
}

/**
 * X.4 / E2E-15 — migration console. The UI only submits an export to the dry run:
 * nothing is written to inventory, guests or reservations, and the approval is a
 * separate, audited action that the API refuses when a blocking issue exists.
 */
export async function runMigrationDryRun(formData: FormData): Promise<void> {
  const sourceLabel = String(formData.get('sourceLabel') ?? '').trim();
  const rawEnvelope = String(formData.get('envelope') ?? '').trim();
  if (!sourceLabel || !rawEnvelope) redirect('/migration?error=invalid');

  let envelope: unknown;
  try {
    envelope = JSON.parse(rawEnvelope);
  } catch {
    redirect('/migration?error=json');
  }

  const res = await apiFetch<{ code?: string }>('/migration/dry-runs', {
    method: 'POST',
    body: JSON.stringify({ sourceLabel, envelope })
  });
  revalidatePath('/migration');
  if (res.status > 299) redirect('/migration?error=' + (res.status === 422 ? 'envelope' : 'invalid'));
  redirect('/migration?created=1');
}

export async function approveMigrationCutover(formData: FormData): Promise<void> {
  const id = String(formData.get('id') ?? '');
  const note = String(formData.get('note') ?? '').trim();
  if (!id || note.length < 3) redirect('/migration?error=note');

  const res = await apiFetch<{ code?: string }>('/migration/runs/' + encodeURIComponent(id) + '/approve', {
    method: 'POST',
    body: JSON.stringify({ note })
  });
  revalidatePath('/migration');
  if (res.status > 299) redirect('/migration?error=' + (res.data?.code === 'MIGRATION_BLOCKED' ? 'blocked' : 'invalid'));
  redirect('/migration?approved=1');
}

/** APPLY phase (X.4b): the approved export must be presented again so the write
 *  is accepted only when its sha256 matches the payload the dry run reconciled. */
export async function applyMigrationCutover(formData: FormData): Promise<void> {
  const id = String(formData.get('id') ?? '');
  const note = String(formData.get('note') ?? '').trim();
  const rawEnvelope = String(formData.get('envelope') ?? '').trim();
  if (!id || note.length < 3 || !rawEnvelope) redirect('/migration?error=note');

  let envelope: unknown;
  try {
    envelope = JSON.parse(rawEnvelope);
  } catch {
    redirect('/migration?error=json');
  }

  const res = await apiFetch<{ code?: string }>('/migration/runs/' + encodeURIComponent(id) + '/apply', {
    method: 'POST',
    body: JSON.stringify({ envelope, note })
  });
  revalidatePath('/migration');
  if (res.status > 299) {
    const code = res.data?.code;
    redirect(
      '/migration?error=' +
        (code === 'MIGRATION_PAYLOAD_MISMATCH'
          ? 'payload'
          : code === 'MIGRATION_BLOCKED'
            ? 'blocked'
            : code === 'MIGRATION_ALREADY_APPLIED'
              ? 'applied'
              : res.status === 422
                ? 'envelope'
                : 'invalid')
    );
  }
  redirect('/migration?applied=1');
}

/** Create a staff account (FR-25-02 partial). Invitations/email are not implemented yet:
 *  the administrator sets the initial password and hands it over out of band. */
export async function createStaffUser(formData: FormData): Promise<void> {
  const email = String(formData.get('email') ?? '').trim();
  const name = String(formData.get('name') ?? '').trim();
  const role = String(formData.get('role') ?? '').trim();
  const password = String(formData.get('password') ?? '');
  if (!email || !name || !role || password.length < 8) redirect('/users?error=invalid');

  const res = await apiFetch('/users', {
    method: 'POST',
    body: JSON.stringify({ email, name, role, password })
  });
  revalidatePath('/users');
  if (res.status > 299) redirect('/users?error=rejected');
  redirect('/users');
}

/** Disable or reactivate a staff account (FR-25-02). The reason is mandatory and audited. */
export async function setStaffUserStatus(formData: FormData): Promise<void> {
  const id = String(formData.get('id') ?? '').trim();
  const status = String(formData.get('status') ?? '').trim();
  const reason = String(formData.get('reason') ?? '').trim() || `operatore: ${status}`;
  if (!id || (status !== 'active' && status !== 'disabled')) redirect('/users?error=invalid');

  const res = await apiFetch('/users/' + id + '/status', {
    method: 'PATCH',
    body: JSON.stringify({ status, reason })
  });
  revalidatePath('/users');
  if (res.status > 299) {
    const code = (res.data as { code?: string } | undefined)?.code;
    redirect('/users?error=' + (code === 'USER_SELF_DISABLE' ? 'self' : code === 'LAST_ADMIN_REQUIRED' ? 'lastadmin' : 'rejected'));
  }
  redirect('/users');
}

/** Revoke every live session of a colleague (FR-25-02): the account stays active. */
export async function revokeStaffSessions(formData: FormData): Promise<void> {
  const id = String(formData.get('id') ?? '').trim();
  if (!id) redirect('/users?error=rejected');

  const res = await apiFetch('/users/' + id + '/sessions/revoke', {
    method: 'POST',
    body: JSON.stringify({ reason: 'revoca sessioni da elenco utenti' })
  });
  revalidatePath('/users');
  if (res.status > 299) {
    const code = (res.data as { code?: string } | undefined)?.code;
    redirect('/users?error=' + (code === 'SESSION_ALREADY_REVOKED' ? 'session-dead' : 'rejected'));
  }
  const revoked = (res.data as { revoked?: number } | undefined)?.revoked ?? 0;
  redirect('/users?revoked=' + revoked);
}

/** Revoke one chosen session of a colleague (FR-25-02, T3.20): the account
 *  and the other sessions keep working; only the selected session dies. */
export async function revokeStaffSession(formData: FormData): Promise<void> {
  const id = String(formData.get('id') ?? '').trim();
  const sessionId = String(formData.get('sessionId') ?? '').trim();
  const base = '/users/' + id + '/sessions';
  if (!id || !sessionId) redirect('/users?error=rejected');

  const res = await apiFetch('/users/' + id + '/sessions/revoke', {
    method: 'POST',
    body: JSON.stringify({ reason: 'revoca singola sessione da elenco utenti', sessionId })
  });
  revalidatePath(base);
  if (res.status > 299) {
    const code = (res.data as { code?: string } | undefined)?.code;
    redirect(base + '?error=' + (code === 'SESSION_ALREADY_REVOKED' ? 'session-dead' : 'rejected'));
  }
  redirect(base + '?revoked=1');
}

/** Invite a colleague (FR-25-02): identity and role now, password chosen by them. */
export async function createStaffInvite(formData: FormData): Promise<void> {
  const email = String(formData.get('email') ?? '').trim();
  const name = String(formData.get('name') ?? '').trim();
  const role = String(formData.get('role') ?? '').trim();
  if (!email || !name || !role) redirect('/users?error=invite-invalid');

  const res = await apiFetch('/users/invites', {
    method: 'POST',
    body: JSON.stringify({ email, name, role })
  });
  revalidatePath('/users');
  if (res.status > 299) redirect('/users?error=invite-rejected');
  const link = (res.data as { acceptPath?: string } | undefined)?.acceptPath ?? '';
  redirect('/users?invited=' + encodeURIComponent(link));
}

/** Revoke a pending invitation (the link stops working immediately). */
export async function revokeStaffInvite(formData: FormData): Promise<void> {
  const id = String(formData.get('id') ?? '').trim();
  if (!id) redirect('/users?error=invite-rejected');
  const res = await apiFetch('/users/invites/' + id + '/revoke', { method: 'PATCH' });
  revalidatePath('/users');
  if (res.status > 299) redirect('/users?error=invite-rejected');
  redirect('/users');
}

/** Public acceptance of an invitation: the invitee chooses the password. */
export async function acceptStaffInvite(formData: FormData): Promise<void> {
  const token = String(formData.get('token') ?? '').trim();
  const password = String(formData.get('password') ?? '');
  if (!token || password.length < 8) redirect('/invite/' + encodeURIComponent(token) + '?error=short');

  const res = await apiFetch('/public/invites/' + encodeURIComponent(token) + '/accept', {
    method: 'POST',
    body: JSON.stringify({ password })
  });
  if (res.status > 299) {
    const code = (res.data as { code?: string } | undefined)?.code ?? 'rejected';
    redirect('/invite/' + encodeURIComponent(token) + '?error=' + code);
  }
  redirect('/?account=creato');
}

/** Pause/resume an outbound connector (FR-25-06). Pausing needs a reason. */
export async function toggleConnectorAction(formData: FormData): Promise<void> {
  const key = String(formData.get('key') ?? '');
  const enabled = String(formData.get('enabled') ?? '') === 'true';
  const reason = String(formData.get('reason') ?? '').trim();
  if (!key) redirect('/integrations?error=connector');
  const res = await apiFetch(`/integrations/connectors/${encodeURIComponent(key)}`, {
    method: 'PATCH',
    body: JSON.stringify({ enabled, reason: reason.length >= 3 ? reason : 'Ripresa manuale dal pannello integrazioni' })
  });
  if (res.status >= 300) redirect('/integrations?error=connector');
  revalidatePath('/integrations');
}
