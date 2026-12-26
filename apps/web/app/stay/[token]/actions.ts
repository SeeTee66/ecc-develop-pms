'use server';

import { redirect } from 'next/navigation';

import { apiFetch } from '@/lib/api';

/** Guest portal actions (FR-13): anonymous, authorised only by the token. */
export async function saveArrival(formData: FormData): Promise<void> {
  const token = String(formData.get('token') ?? '');
  const arrivalTime = String(formData.get('arrivalTime') ?? '').trim();
  const notes = String(formData.get('notes') ?? '').trim();
  if (!token) redirect('/');

  const res = await apiFetch(`/public/stay/${encodeURIComponent(token)}/preferences`, {
    method: 'POST',
    body: JSON.stringify({ arrivalTime, notes: notes || undefined })
  });
  redirect(`/stay/${encodeURIComponent(token)}${res.status <= 299 ? '?saved=1' : '?error=1'}`);
}

export async function sendRequest(formData: FormData): Promise<void> {
  const token = String(formData.get('token') ?? '');
  const kind = String(formData.get('kind') ?? 'other');
  const note = String(formData.get('note') ?? '').trim();
  if (!token) redirect('/');

  const res = await apiFetch(`/public/stay/${encodeURIComponent(token)}/requests`, {
    method: 'POST',
    body: JSON.stringify({ kind, note: note || undefined })
  });
  redirect(`/stay/${encodeURIComponent(token)}${res.status <= 299 ? '?sent=1' : '?error=1'}`);
}

/** FR-15-03/04: the guest orders an offer; the API posts one charge on the room folio. */
export async function buyUpsell(formData: FormData): Promise<void> {
  const token = String(formData.get('token') ?? '');
  const offerId = String(formData.get('offerId') ?? '');
  if (!token) redirect('/');

  const res = await apiFetch<{ code?: string }>(`/public/stay/${encodeURIComponent(token)}/upsells`, {
    method: 'POST',
    body: JSON.stringify({ offerId })
  });
  if (res.status > 299) {
    const code = res.data?.code;
    const mapped =
      code === 'OFFER_ALREADY_SOLD'
        ? 'already'
        : code === 'STAY_NOT_IN_HOUSE'
          ? 'stay'
          : code === 'FOLIO_REQUIRED' || code === 'FOLIO_CLOSED'
            ? 'folio'
            : code === 'OFFER_INACTIVE'
              ? 'inactive'
              : 'invalid';
    redirect(`/stay/${encodeURIComponent(token)}?error=${mapped}`);
  }
  redirect(`/stay/${encodeURIComponent(token)}?bought=1`);
}
