'use server';

import { redirect } from 'next/navigation';

import { apiFetch } from '@/lib/api';

/**
 * Public booking (FR-09): the browser talks only to our own server action, which
 * takes a hold and immediately converts it with an idempotency key. If the hold
 * cannot be taken, the guest is bounced back with a reason instead of a half-booked stay.
 */
export async function bookRoom(formData: FormData): Promise<void> {
  const slug = String(formData.get('slug') ?? '');
  const roomId = String(formData.get('roomId') ?? '');
  const checkIn = String(formData.get('checkIn') ?? '');
  const checkOut = String(formData.get('checkOut') ?? '');
  const guestName = String(formData.get('guestName') ?? '').trim();
  const guestEmail = String(formData.get('guestEmail') ?? '').trim();

  const back = `/book/${encodeURIComponent(slug)}?from=${encodeURIComponent(checkIn)}&to=${encodeURIComponent(checkOut)}`;
  if (!slug || !roomId || !guestName || !guestEmail) redirect(`${back}&error=invalid`);

  const hold = await apiFetch<{ token: string }>(`/public/hotels/${encodeURIComponent(slug)}/holds`, {
    method: 'POST',
    body: JSON.stringify({ roomId, checkIn, checkOut, guestName, guestEmail })
  });
  if (hold.status !== 201) redirect(`${back}&error=unavailable`);

  const booked = await apiFetch<{
    reservationId: string;
    portalToken: string;
    cancellation: { deadline: string } | null;
    deposit: { amount: { amount: number }; balance: { amount: number } } | null;
  }>(`/public/hotels/${encodeURIComponent(slug)}/bookings`, {
    method: 'POST',
    headers: { 'idempotency-key': crypto.randomUUID() },
    body: JSON.stringify({ holdToken: hold.data.token, guestEmail })
  });
  if (booked.status !== 201) redirect(`${back}&error=unavailable`);

  const deposit = booked.data.deposit?.amount.amount ?? 0;
  const balance = booked.data.deposit?.balance.amount ?? 0;
  const deadline = booked.data.cancellation?.deadline ?? '';
  redirect(
    `${back}&confirmed=${encodeURIComponent(booked.data.reservationId)}&deposit=${deposit}&balance=${balance}&cancelBy=${encodeURIComponent(deadline)}&portal=${encodeURIComponent(booked.data.portalToken)}`
  );
}
