/**
 * T0 front-office E2E (real stack: PostgreSQL + NestJS API + Next web).
 *
 * Covers the flows that were verified manually during the UI increment and adds
 * a hard-failing regression for each: login, room creation + cleaning state
 * machine, availability, reservation lifecycle, front-office stay lifecycle and
 * the business-date close.
 */
import { expect, test } from '@playwright/test';

import { isoDate, login, seedTenant } from './fixtures';

const CHECK_IN = isoDate(14);
const CHECK_OUT = isoDate(16);

test.describe.configure({ mode: 'serial' });

test('login page rejects bad credentials and accepts the seeded admin', async ({ page }) => {
  const tenant = await seedTenant();

  await page.goto('/');
  await page.getByLabel('Email').fill(tenant.email);
  await page.getByLabel('Password').fill('wrong-password');
  await page.getByRole('button', { name: 'Accedi' }).click();
  await expect(page.locator('p[role="alert"]')).toContainText('Credenziali non valide');

  await login(page, tenant);
  await expect(page.getByText(tenant.name)).toBeVisible();
});

test('operator creates a room, advances its cleaning state and sees it in availability', async ({ page }) => {
  const tenant = await seedTenant();
  await login(page, tenant);

  await page.getByLabel('Nome').fill('Camera E2E');
  await page.getByLabel('Tariffa base (EUR/notte)').fill('123.45');
  await page.getByRole('button', { name: 'Aggiungi camera' }).click();

  const row = page.getByRole('row', { name: /Camera E2E/ });
  await expect(row).toBeVisible();
  await expect(row).toContainText('123.45 EUR');
  await expect(row).toContainText('Da pulire');

  // dirty → in_cleaning (the only allowed first move) with a reason.
  await row.getByPlaceholder('motivo').fill('pulizia avviata');
  await row.getByRole('button', { name: 'Salva' }).click();
  await expect(row).toContainText('In pulizia');

  await page.goto(`/reservations?from=${CHECK_IN}&to=${CHECK_OUT}`);
  await expect(page.getByText('Camera E2E: vendibile')).toBeVisible();
});

test('reservation lifecycle: create → confirm → availability blocked', async ({ page }) => {
  const tenant = await seedTenant();
  await login(page, tenant);

  await page.getByLabel('Nome').fill('Suite E2E');
  await page.getByLabel('Tariffa base (EUR/notte)').fill('200');
  await page.getByRole('button', { name: 'Aggiungi camera' }).click();
  await expect(page.getByRole('row', { name: /Suite E2E/ })).toBeVisible();

  await page.goto('/reservations');
  await page.locator('select[name="roomId"]').selectOption({ label: 'Suite E2E' });
  await page.locator('input[name="checkIn"]').fill(CHECK_IN);
  await page.locator('input[name="checkOut"]').fill(CHECK_OUT);
  await page.getByLabel('Ospite', { exact: true }).fill('Giulia E2E');
  await page.getByRole('button', { name: 'Prenota' }).click();

  const row = page.getByRole('row', { name: /Giulia E2E/ });
  await expect(row).toContainText('Provvisoria');
  // Price snapshot taken at creation from the room base rate (2 nights × 200).
  await expect(row).toContainText('400.00 EUR');

  await row.getByRole('button', { name: 'Conferma' }).click();
  await expect(row).toContainText('Confermata');

  await page.goto(`/reservations?from=${CHECK_IN}&to=${CHECK_OUT}`);
  await expect(page.getByText('Suite E2E: occupata')).toBeVisible();
});

test('front-office: open stay from a confirmed reservation, check in, check out', async ({ page }) => {
  const tenant = await seedTenant();
  await login(page, tenant);

  await page.getByLabel('Nome').fill('Camera FO');
  await page.getByLabel('Tariffa base (EUR/notte)').fill('150');
  await page.getByRole('button', { name: 'Aggiungi camera' }).click();

  await page.goto('/reservations');
  await page.locator('select[name="roomId"]').selectOption({ label: 'Camera FO' });
  await page.locator('input[name="checkIn"]').fill(CHECK_IN);
  await page.locator('input[name="checkOut"]').fill(CHECK_OUT);
  await page.getByLabel('Ospite', { exact: true }).fill('Luca E2E');
  await page.getByRole('button', { name: 'Prenota' }).click();
  const reservationRow = page.getByRole('row', { name: /Luca E2E/ });
  await reservationRow.getByRole('button', { name: 'Conferma' }).click();
  // Wait for the confirmation to land before navigating away: a disputed
  // navigation can abort the server action and leave the reservation provisional.
  await expect(reservationRow).toContainText('Confermata');

  await page.goto('/stays');
  await page.getByRole('button', { name: 'Apri soggiorno' }).click();

  const row = page.getByRole('row', { name: /Luca E2E/ });
  await expect(row).toContainText('In attesa');

  await row.getByPlaceholder('motivo').fill('arrivo in reception');
  await row.getByRole('button', { name: 'Check-in' }).click();
  await expect(row).toContainText('In casa');

  await row.getByPlaceholder('motivo').fill('partenza verificata');
  await row.getByRole('button', { name: 'Check-out' }).click();
  await expect(row).toContainText('Terminato');
  await expect(row).toContainText('—');

  // The check-out enqueued the cleaning task for the room.
  await page.goto('/housekeeping');
  const taskRow = page.getByRole('row', { name: /Pulizia post check-out/ });
  await expect(taskRow).toContainText('Check-out');
  await taskRow.getByRole('button', { name: 'Assegna a me' }).click();
  await expect(page.getByRole('row', { name: /Pulizia post check-out/ })).toContainText('In corso');
  await page.getByRole('row', { name: /Pulizia post check-out/ }).getByPlaceholder('note').fill('camera rifatta');
  await page.getByRole('row', { name: /Pulizia post check-out/ }).getByRole('button', { name: 'Completa' }).click();
  await expect(page.getByRole('row', { name: /Pulizia post check-out/ })).toContainText('Completato');
});

test('business-date close runs from the UI and advances the property date', async ({ page }) => {
  const tenant = await seedTenant();
  await login(page, tenant);

  const header = page.locator('header');
  const before = (await header.textContent()) ?? '';
  const match = before.match(/(\d{4}-\d{2}-\d{2})/);
  expect(match).not.toBeNull();
  const businessDate = match![1]!;

  await page.goto('/close');
  await page.getByRole('button', { name: 'Esegui chiusura' }).click();

  // After the close the pointer has advanced: the panel shows the previous run.
  await expect(page.getByText('Ultima chiusura registrata')).toBeVisible();
  await expect(page.getByText(`Ultima chiusura registrata: ${businessDate}`)).toBeVisible();

  const after = (await page.locator('header').textContent()) ?? '';
  expect(after).not.toContain(businessDate);
});

test('rates: create a plan, quote it night by night, deactivate it', async ({ page }) => {
  const tenant = await seedTenant();
  await login(page, tenant);

  await page.getByLabel('Nome').fill('Camera Tariffe');
  await page.getByLabel('Tariffa base (EUR/notte)').fill('100');
  await page.getByRole('button', { name: 'Aggiungi camera' }).click();
  await expect(page.getByRole('row', { name: /Camera Tariffe/ })).toBeVisible();

  await page.goto('/rates');
  const planForm = page.locator('form').filter({ has: page.locator('input[name="name"]') }).first();
  await planForm.locator('input[name="name"]').fill('Maggio');
  await planForm.locator('input[name="amount"]').fill('120');
  await planForm.locator('input[name="validFrom"]').fill('2026-05-01');
  await planForm.locator('input[name="validTo"]').fill('2026-05-31');
  await planForm.getByRole('button', { name: 'Aggiungi piano' }).click();

  const row = page.getByRole('row', { name: /Maggio/ });
  await expect(row).toContainText('120.00 EUR');
  await expect(row).toContainText('Struttura');

  // Quote 2 nights inside the plan + 1 outside (base rate 100).
  const quoteForm = page.locator('form').filter({ has: page.locator('input[name="from"]') }).first();
  await quoteForm.locator('input[name="from"]').fill('2026-04-30');
  await quoteForm.locator('input[name="to"]').fill('2026-05-02');
  await quoteForm.getByRole('button', { name: 'Calcola' }).click();

  const quoteSection = page.locator('section').filter({ hasText: 'Preventivo notte per notte' });
  await expect(quoteSection.getByRole('row', { name: /2026-04-30/ })).toContainText('100.00 EUR');
  await expect(quoteSection.getByRole('row', { name: /^.*2026-05-01/ })).toContainText('120.00 EUR');
  await expect(quoteSection.getByText('Totale 2 notti: 220.00 EUR')).toBeVisible();

  await row.getByPlaceholder('motivo').fill('fine stagione');
  await row.getByRole('button', { name: 'Ritira' }).click();
  await expect(page.getByText('Nessun piano attivo.')).toBeVisible();
});

test('planning: grid shows the room, a block removes inventory and can be released', async ({ page }) => {
  const tenant = await seedTenant();
  await login(page, tenant);

  await page.getByLabel('Nome').fill('Camera Piano');
  await page.getByLabel('Tariffa base (EUR/notte)').fill('90');
  await page.getByRole('button', { name: 'Aggiungi camera' }).click();
  await expect(page.getByRole('row', { name: /Camera Piano/ })).toBeVisible();

  await page.goto('/planning');
  await expect(page.getByRole('row', { name: /Camera Piano/ }).first()).toBeVisible();

  const blockForm = page.locator('form').filter({ has: page.locator('input[name="reason"][placeholder="manutenzione"]') }).first();
  await blockForm.locator('select[name="roomId"]').selectOption({ label: 'Camera Piano' });
  await blockForm.locator('input[name="from"]').fill(CHECK_IN);
  await blockForm.locator('input[name="to"]').fill(isoDate(15));
  await blockForm.locator('input[name="reason"]').fill('manutenzione caldaia');
  await blockForm.getByRole('button', { name: 'Blocca' }).click();

  const blockRow = page.getByRole('row', { name: /manutenzione caldaia/ });
  await expect(blockRow).toBeVisible();

  await page.goto(`/planning?from=${CHECK_IN}&to=${isoDate(15)}`);
  await expect(page.getByText('bloccata').first()).toBeVisible();

  await blockRow.getByPlaceholder('motivo').fill('riparazione conclusa');
  await blockRow.getByRole('button', { name: 'Sblocca' }).click();
  await expect(page.getByText('Nessun blocco attivo.')).toBeVisible();

  // ARI push to the channel manager (sandbox): one room × one night.
  const pushForm = page.locator('form').filter({ has: page.getByRole('button', { name: 'Invia disponibilità e prezzi' }) }).first();
  await pushForm.locator('input[name="from"]').fill(CHECK_IN);
  await pushForm.locator('input[name="to"]').fill(isoDate(15));
  await pushForm.getByRole('button', { name: 'Invia disponibilità e prezzi' }).click();
  await expect(page.getByRole('status')).toContainText('Inviati 1 aggiornamenti al channel manager');
});

test('cashiering: folio posts the sold nights, takes a payment and closes at zero', async ({ page }) => {
  const tenant = await seedTenant();
  await login(page, tenant);

  await page.getByLabel('Nome').fill('Cassa FO');
  await page.getByLabel('Tariffa base (EUR/notte)').fill('100');
  await page.getByRole('button', { name: 'Aggiungi camera' }).click();

  await page.goto('/reservations');
  await page.locator('select[name="roomId"]').selectOption({ label: 'Cassa FO' });
  await page.locator('input[name="checkIn"]').fill(CHECK_IN);
  await page.locator('input[name="checkOut"]').fill(CHECK_OUT);
  await page.getByLabel('Ospite', { exact: true }).fill('Paolo Cassa');
  await page.getByRole('button', { name: 'Prenota' }).click();

  const reservationRow = page.getByRole('row', { name: /Paolo Cassa/ });
  await reservationRow.getByRole('button', { name: 'Conferma' }).click();
  await expect(reservationRow).toContainText('Confermata');

  await page.goto('/stays');
  await page.getByRole('button', { name: 'Apri soggiorno' }).click();
  await expect(page.getByRole('row', { name: /Paolo Cassa/ }).first()).toBeVisible();

  await page.goto('/cashiering');
  const row = page.getByRole('row', { name: /Cassa FO/ });
  await row.getByRole('button', { name: 'Apri cassa' }).click();

  // Two nights sold at 100.00 each, posted from the snapshot.
  await expect(page.getByRole('row', { name: /Cassa FO/ })).toContainText('200.00 EUR');
  await expect(page.getByRole('row', { name: /Cassa FO/ })).toContainText('Aperta');

  const folioRow = page.getByRole('row', { name: /Cassa FO/ });
  await folioRow.locator('select[name="type"]').selectOption('payment');
  await folioRow.locator('input[name="amount"]').fill('200');
  await folioRow.locator('input[name="description"]').fill('carta di credito');
  await folioRow.getByRole('button', { name: 'Registra' }).click();

  await expect(page.getByRole('row', { name: /Cassa FO/ })).toContainText('0.00 EUR');

  const closable = page.getByRole('row', { name: /Cassa FO/ });
  await closable.getByPlaceholder('motivo chiusura').fill('check-out saldato');
  await closable.getByRole('button', { name: 'Chiudi cassa' }).click();

  await expect(page.getByRole('row', { name: /Cassa FO/ }).getByText('Chiusa').first()).toBeVisible();
});

test('maintenance: report a defect and resolve it with an outcome', async ({ page }) => {
  const tenant = await seedTenant();
  await login(page, tenant);

  await page.getByLabel('Nome').fill('Camera Guasti');
  await page.getByLabel('Tariffa base (EUR/notte)').fill('80');
  await page.getByRole('button', { name: 'Aggiungi camera' }).click();
  await expect(page.getByRole('row', { name: /Camera Guasti/ })).toBeVisible();

  await page.goto('/housekeeping');
  // The task form also has a `title` field: select by the priority control, unique to tickets.
  const form = page.locator('form').filter({ has: page.locator('select[name="priority"]') }).first();
  await form.locator('select[name="roomId"]').selectOption({ label: 'Camera Guasti' });
  await form.locator('select[name="priority"]').selectOption('1');
  await form.locator('input[name="title"]').fill('Perdita condizionatore');
  await form.locator('input[name="description"]').fill('acqua sul pavimento');
  await form.getByRole('button', { name: 'Segnala' }).click();

  const row = page.getByRole('row', { name: /Perdita condizionatore/ });
  await expect(row).toContainText('Urgente');
  await expect(row).toContainText('Aperto');

  await row.getByPlaceholder('esito').fill('guarnizione sostituita');
  await row.getByRole('button', { name: 'Risolvi' }).click();
  await expect(page.getByText('Nessun guasto aperto.')).toBeVisible();
});

test('public booking: a guest sees live availability, holds and books directly', async ({ page }) => {
  const tenant = await seedTenant();
  await login(page, tenant);

  await page.getByLabel('Nome').fill('Doppia Web');
  await page.getByLabel('Tariffa base (EUR/notte)').fill('150');
  await page.getByRole('button', { name: 'Aggiungi camera' }).click();
  await expect(page.getByRole('row', { name: /Doppia Web/ })).toBeVisible();

  // The public surface is reachable by slug; the session cookie is irrelevant there.
  await page.goto(`/book/${tenant.slug}?from=${CHECK_IN}&to=${CHECK_OUT}`);
  await expect(page.getByRole('heading', { name: 'Doppia Web' })).toBeVisible();
  await expect(page.getByText('300.00 EUR')).toBeVisible(); // 2 nights × 150 from the quote

  const card = page.locator('article').filter({ hasText: 'Doppia Web' });
  await card.getByLabel('Nome').fill('Ospite Web');
  await card.getByLabel('Email').fill('web@example.com');
  await card.getByRole('button', { name: 'Prenota' }).click();

  await expect(page.getByRole('status')).toContainText('Prenotazione registrata');
  await expect(page.getByRole('status')).toContainText('Caparra 30%: 90.00 EUR'); // 30% of 300, rounded up
  // Cancellation policy snapshotted at sale: 7 days before arrival.
  await expect(page.getByRole('status')).toContainText('Cancellazione gratuita fino al');

  // The staff side sees the sale with the price snapshot already attached.
  await page.goto('/reservations');
  const row = page.getByRole('row', { name: /Ospite Web/ });
  await expect(row).toContainText('Provvisoria');
  await expect(row).toContainText('300.00 EUR');
  await expect(row).toContainText('Da pagare'); // deposit intent pending until the provider confirms
});

test('analytics: occupancy, ADR and RevPAR come from the sold nights', async ({ page }) => {
  const tenant = await seedTenant();
  await login(page, tenant);

  await page.getByLabel('Nome').fill('Camera KPI');
  await page.getByLabel('Tariffa base (EUR/notte)').fill('200');
  await page.getByRole('button', { name: 'Aggiungi camera' }).click();
  await expect(page.getByRole('row', { name: /Camera KPI/ })).toBeVisible();

  await page.goto('/reservations');
  await page.locator('select[name="roomId"]').selectOption({ label: 'Camera KPI' });
  await page.locator('input[name="checkIn"]').fill(CHECK_IN);
  await page.locator('input[name="checkOut"]').fill(CHECK_OUT);
  await page.getByLabel('Ospite', { exact: true }).fill('Ospite KPI');
  await page.getByRole('button', { name: 'Prenota' }).click();
  await expect(page.getByRole('row', { name: /Ospite KPI/ })).toContainText('Provvisoria');

  // One room, two sold nights over a two-day window: 100% occupancy, ADR = RevPAR.
  await page.goto(`/analytics?from=${CHECK_IN}&to=${CHECK_OUT}`);
  await expect(page.getByTestId('occupancy')).toHaveText('100.0%');
  await expect(page.getByTestId('adr')).toHaveText('200.00 EUR');
  await expect(page.getByTestId('revpar')).toHaveText('200.00 EUR');
  await expect(page.getByTestId('revenue')).toHaveText('400.00 EUR'); // 2 notti × 200
  await expect(page.getByText('2 di 2 notti disponibili')).toBeVisible();
  await expect(page.getByTestId('pace-occupancy')).toHaveText('100.0%');
  await expect(page.getByTestId('pace-pickup-nights')).toHaveText('2');
  await expect(page.getByTestId('pace-pickup-revenue')).toHaveText('400.00 EUR');
});

test('guests: create a profile, register consent and anonymise it (GDPR)', async ({ page }) => {
  const tenant = await seedTenant();
  await login(page, tenant);

  await page.goto('/guests');
  await page.getByLabel('Nome', { exact: true }).fill('Elena');
  await page.getByLabel('Cognome').fill('Test');
  await page.getByLabel('Email').fill('elena.test@example.com');
  await page.getByRole('button', { name: 'Aggiungi ospite' }).click();

  const row = page.getByRole('row', { name: /Elena Test/ });
  await expect(row).toContainText('elena.test@example.com');
  await expect(row).toContainText('Marketing no');

  await row.getByRole('button', { name: 'Registra consenso' }).click();
  await expect(page.getByRole('row', { name: /Elena Test/ })).toContainText('Marketing sì');

  await page.getByRole('row', { name: /Elena Test/ }).getByRole('button', { name: 'Anonimizza (GDPR)' }).click();
  await expect(page.getByText('Nessun ospite censito.')).toBeVisible();
});

test('guest portal: arrival time and a pre-stay request reach reception', async ({ page }) => {
  const tenant = await seedTenant();
  await login(page, tenant);

  await page.getByLabel('Nome').fill('Camera Portale');
  await page.getByLabel('Tariffa base (EUR/notte)').fill('120');
  await page.getByRole('button', { name: 'Aggiungi camera' }).click();
  await expect(page.getByRole('row', { name: /Camera Portale/ })).toBeVisible();

  await page.goto(`/book/${tenant.slug}?from=${CHECK_IN}&to=${CHECK_OUT}`);
  const card = page.locator('article').filter({ hasText: 'Camera Portale' });
  await card.getByLabel('Nome').fill('Giulia Portale');
  await card.getByLabel('Email').fill('giulia.portale@example.com');
  await card.getByRole('button', { name: 'Prenota' }).click();

  const status = page.getByRole('status');
  await expect(status).toContainText('Prenotazione registrata');
  await page.getByRole('link', { name: 'Gestisci il soggiorno' }).click();

  await expect(page.getByText('Ciao Giulia')).toBeVisible();
  await page.getByLabel('Orario previsto').fill('20:15');
  await page.getByRole('button', { name: 'Salva orario' }).click();
  await expect(page.getByRole('status')).toContainText('Orario di arrivo salvato');

  await page.getByLabel('Cosa ti serve').selectOption({ label: 'Culla' });
  await page.getByLabel('Dettagli').fill('Culla per bimba di 2 anni');
  await page.getByRole('button', { name: 'Invia richiesta' }).click();
  await expect(page.getByRole('status')).toContainText('Richiesta inviata');
  await expect(page.getByText('Culla — Culla per bimba di 2 anni')).toBeVisible();

  // Reception sees the same request and closes it.
  await page.goto('/stays');
  const requestRow = page.locator('li').filter({ hasText: 'Culla per bimba di 2 anni' }).first();
  await expect(requestRow).toBeVisible();
  await requestRow.getByRole('button', { name: 'Gestita' }).click();
  await expect(page.getByText('Nessuna richiesta aperta.')).toBeVisible();
});

test('messages: staff writes to the guest and the thread shows up in the portal', async ({ page }) => {
  const tenant = await seedTenant();
  await login(page, tenant);

  await page.getByLabel('Nome').fill('Camera Inbox');
  await page.getByLabel('Tariffa base (EUR/notte)').fill('90');
  await page.getByRole('button', { name: 'Aggiungi camera' }).click();
  await expect(page.getByRole('row', { name: /Camera Inbox/ })).toBeVisible();

  await page.goto(`/reservations?from=${CHECK_IN}&to=${CHECK_OUT}`);
  await page.locator('select[name="roomId"]').selectOption({ label: 'Camera Inbox' });
  await page.locator('input[name="checkIn"]').fill(CHECK_IN);
  await page.locator('input[name="checkOut"]').fill(CHECK_OUT);
  await page.getByLabel('Ospite', { exact: true }).fill('Marco Inbox');
  await page.getByLabel('Email ospite (facoltativa)').fill('marco.inbox@example.com');
  await page.getByRole('button', { name: 'Prenota' }).click();
  await expect(page.getByRole('row', { name: /Marco Inbox/ })).toBeVisible();

  await page.goto('/messages');
  const thread = page.locator('li').filter({ hasText: 'Marco Inbox' }).first();
  await expect(thread).toContainText('marco.inbox@example.com');
  await thread.getByLabel('Oggetto').fill('Benvenuto');
  await thread.getByLabel('Testo').fill('La camera è pronta dalle 14.');
  await thread.getByRole('button', { name: 'Invia' }).click();

  await expect(page.getByRole('status')).toContainText('Messaggio registrato');
  const updated = page.locator('li').filter({ hasText: 'Marco Inbox' }).first();
  await expect(updated).toContainText('La camera è pronta dalle 14.');

  await updated.getByRole('link', { name: 'Portale ospite' }).click();
  await expect(page.getByText('La camera è pronta dalle 14.')).toBeVisible();

  // Read-only AI draft: text appears, nothing is sent or changed.
  await page.goto('/messages');
  const threadAgain = page.locator('li').filter({ hasText: 'Marco Inbox' }).first();
  await threadAgain.getByRole('button', { name: 'Suggerisci risposta' }).click();
  await expect(page.getByRole('status')).toContainText('Bozza AI generata');
  await expect(page.getByTestId('ai-draft')).toContainText('Marco Inbox');
});

test("groups: contract holds rooms, a pickup becomes a reservation and the residual is released", async ({ page }) => {
  const tenant = await seedTenant();
  await login(page, tenant);

  await page.getByLabel("Nome").fill("Camera Gruppi UNO");
  await page.getByLabel("Tariffa base (EUR/notte)").fill("100");
  await page.getByRole("button", { name: "Aggiungi camera" }).click();
  await expect(page.getByRole("row", { name: /Camera Gruppi UNO/ })).toBeVisible();

  await page.getByLabel("Nome").fill("Camera Gruppi DUE");
  await page.getByLabel("Tariffa base (EUR/notte)").fill("110");
  await page.getByRole("button", { name: "Aggiungi camera" }).click();
  await expect(page.getByRole("row", { name: /Camera Gruppi DUE/ })).toBeVisible();

  const from = isoDate(50);
  const to = isoDate(52);
  await page.goto("/groups");
  await page.getByLabel("Nome gruppo").fill("Convegno UI");
  await page.getByLabel("Azienda").fill("UI Srl");
  await page.getByLabel("Tariffa concordata (EUR/notte, facoltativa)").fill("12000");
  await page.locator("input[name=checkIn]").fill(from);
  await page.locator("input[name=checkOut]").fill(to);
  await page.locator("input[name=cutoffDate]").fill(isoDate(49));
  await page.locator("select[name=roomIds]").selectOption([{ label: "Camera Gruppi UNO" }, { label: "Camera Gruppi DUE" }]);
  await page.getByRole("button", { name: "Crea contratto" }).click();

  const block = page.getByTestId("group-block").filter({ hasText: "Convegno UI" });
  await expect(block).toContainText("Aperto");
  await expect(block.getByTestId("group-room-nights")).toHaveText("4");

  // The held nights are not for sale (single counting path with planning blocks).
  await page.goto(`/planning?from=${from}&to=${to}`);
  const gridRow = page.getByRole("row", { name: /Camera Gruppi UNO/ });
  await expect(gridRow.getByText("bloccata").first()).toBeVisible();

  // Pick the first room up: a confirmed reservation appears, held nights drop to two.
  await page.goto("/groups");
  const openBlock = page.getByTestId("group-block").filter({ hasText: "Convegno UI" });
  const segment = openBlock.locator("li").filter({ hasText: "Camera Gruppi UNO" });
  await segment.getByPlaceholder("Ospite da assegnare").fill("Paolo Gruppi");
  await segment.getByRole("button", { name: "Ritira camera" }).click();

  const pickedBlock = page.getByTestId("group-block").filter({ hasText: "Convegno UI" });
  await expect(pickedBlock.getByTestId("group-room-nights")).toHaveText("2");
  await expect(pickedBlock.getByTestId("group-pickup-nights")).toHaveText("2");

  await page.goto("/reservations");
  await expect(page.getByRole("row", { name: /Paolo Gruppi/ })).toContainText("Camera Gruppi UNO");

  // Residual release: the remaining held nights go back on sale.
  await page.goto("/groups");
  const residual = page.getByTestId("group-block").filter({ hasText: "Convegno UI" });
  await residual.getByRole("button", { name: "Rilascia residuo" }).click();
  const released = page.getByTestId("group-block").filter({ hasText: "Convegno UI" });
  await expect(released).toContainText("Rilasciato");
  await expect(released.getByTestId("group-room-nights")).toHaveText("0");
  await expect(released.getByTestId("group-pickup-nights")).toHaveText("2");
});

test("revenue: suggestions follow occupancy and are never applied automatically", async ({ page }) => {
  const tenant = await seedTenant();
  await login(page, tenant);

  await page.getByLabel("Nome").fill("Camera Revenue");
  await page.getByLabel("Tariffa base (EUR/notte)").fill("100");
  await page.getByRole("button", { name: "Aggiungi camera" }).click();
  await expect(page.getByRole("row", { name: /Camera Revenue/ })).toBeVisible();

  const from = isoDate(80);
  const to = isoDate(82);
  await page.goto(`/book/${tenant.slug}?from=${from}&to=${isoDate(81)}`);
  const card = page.locator("article").filter({ hasText: "Camera Revenue" });
  await card.getByLabel("Nome").fill("Ospite Revenue");
  await card.getByLabel("Email").fill("revenue.guest@example.com");
  await card.getByRole("button", { name: "Prenota" }).click();
  await expect(page.getByRole("status")).toContainText("Prenotazione registrata");

  await page.goto("/revenue");
  const generate = page.locator("form").filter({ has: page.getByRole("button", { name: "Genera suggerimenti" }) });
  await generate.locator("input[name=from]").fill(from);
  await generate.locator("input[name=to]").fill(to);
  await generate.getByRole("button", { name: "Genera suggerimenti" }).click();

  const rows = page.getByTestId("revenue-row");
  await expect(rows).toHaveCount(2);
  await expect(page.getByTestId("revenue-delta").filter({ hasText: "+15%" })).toHaveCount(1);
  await expect(page.getByTestId("revenue-delta").filter({ hasText: "-15%" })).toHaveCount(1);
  await expect(rows.first()).toContainText("nessuna applicazione automatica");

  // FR-07-04: the same demand inputs also advise a minimum stay. The sold-out
  // night asks for 3 nights, the empty one reopens short stays with 1.
  const generateRestrictions = page.locator("form").filter({ has: page.getByRole("button", { name: "Genera restrizioni" }) });
  await generateRestrictions.locator("input[name=from]").fill(from);
  await generateRestrictions.locator("input[name=to]").fill(to);
  await generateRestrictions.getByRole("button", { name: "Genera restrizioni" }).click();

  const restrictionRows = page.getByTestId("restriction-row");
  await expect(restrictionRows).toHaveCount(2);
  await expect(page.getByTestId("restriction-suggested").filter({ hasText: "3 notti" })).toHaveCount(1);
  await expect(page.getByTestId("restriction-suggested").filter({ hasText: "1 notte" })).toHaveCount(1);
  await expect(restrictionRows.first()).toContainText("nessuna applicazione automatica");

  // The advice is not applied: no restriction exists for those nights.
  await page.goto("/restrictions");
  await expect(page.getByText("Nessuna restrizione")).toBeVisible();

  await page.goto(`/revenue?from=${from}&to=${to}`);

  // Dismissing removes it from the open list; nothing changes on the room price.
  await rows.first().getByRole("button", { name: "Ignora" }).click();
  await expect(page.getByTestId("revenue-row")).toHaveCount(1);

  // The base rate is untouched: the suggestion was advice only.
  await page.goto("/rooms");
  await expect(page.getByRole("row", { name: /Camera Revenue/ })).toContainText("100.00 EUR");
});

test("operations: housekeeping performance, forecast and segments in one report", async ({ page }) => {
  const tenant = await seedTenant();
  await login(page, tenant);

  await page.getByLabel("Nome").fill("Camera Report");
  await page.getByLabel("Tariffa base (EUR/notte)").fill("100");
  await page.getByRole("button", { name: "Aggiungi camera" }).click();
  await expect(page.getByRole("row", { name: /Camera Report/ })).toBeVisible();

  const today = isoDate(0);
  const to = isoDate(3);
  await page.goto(`/reservations?from=${today}&to=${to}`);
  await page.locator("select[name=roomId]").selectOption({ label: "Camera Report" });
  await page.locator("input[name=checkIn]").fill(isoDate(1));
  await page.locator("input[name=checkOut]").fill(isoDate(3));
  await page.getByLabel("Ospite", { exact: true }).fill("Ospite Report");
  await page.getByRole("button", { name: "Prenota" }).click();
  const reservationRow = page.getByRole("row", { name: /Ospite Report/ });
  await expect(reservationRow).toBeVisible();
  await reservationRow.getByRole("button", { name: "Conferma" }).click();
  await expect(page.getByRole("row", { name: /Ospite Report/ })).toContainText("Confermata");

  await page.goto("/housekeeping");
  const taskForm = page.locator("form").filter({ has: page.locator("select[name=type]") });
  await taskForm.getByLabel("Camera").selectOption({ label: "Camera Report" });
  await taskForm.getByLabel("Titolo").fill("Ispezione report");
  await page.getByRole("button", { name: "Crea" }).click();
  const taskRow = page.getByRole("row", { name: /Ispezione report/ });
  await expect(taskRow).toBeVisible();
  await taskRow.getByRole("button", { name: "Completa" }).click();
  await expect(page.getByRole("row", { name: /Ispezione report/ })).toContainText("Completato");

  await page.goto(`/operations?from=${today}&to=${to}`);
  await expect(page.getByTestId("operations-hk-done")).toHaveText("1");
  await expect(page.getByTestId("operations-forecast-booked")).toHaveText("2");
  const direct = page.getByTestId("operations-segment-direct");
  await expect(direct).toContainText("Diretta");
  await expect(direct).toContainText("200.00 EUR");
});

test("automation: a confirmed reservation creates its task once through the rule engine", async ({ page }) => {
  const tenant = await seedTenant();
  await login(page, tenant);

  await page.getByLabel("Nome").fill("Camera Auto");
  await page.getByLabel("Tariffa base (EUR/notte)").fill("100");
  await page.getByRole("button", { name: "Aggiungi camera" }).click();
  await expect(page.getByRole("row", { name: /Camera Auto/ })).toBeVisible();

  await page.goto("/automation");
  await page.getByLabel("Nome").fill("Prepara conferma");
  await page.getByLabel("Evento").selectOption({ label: "Prenotazione confermata" });
  await page.locator("select[name=taskType]").selectOption({ label: "Ispezione" });
  await page.getByLabel("Titolo attività").fill("Camera da preparare (auto)");
  await page.getByRole("button", { name: "Crea regola" }).click();
  await expect(page.getByTestId("automation-rule").filter({ hasText: "Prepara conferma" })).toContainText("Attiva");

  await page.goto(`/reservations?from=${isoDate(40)}&to=${isoDate(42)}`);
  await page.locator("select[name=roomId]").selectOption({ label: "Camera Auto" });
  await page.locator("input[name=checkIn]").fill(isoDate(40));
  await page.locator("input[name=checkOut]").fill(isoDate(42));
  await page.getByLabel("Ospite", { exact: true }).fill("Ospite Auto");
  await page.getByRole("button", { name: "Prenota" }).click();
  const row = page.getByRole("row", { name: /Ospite Auto/ });
  await expect(row).toBeVisible();
  await row.getByRole("button", { name: "Conferma" }).click();
  await expect(page.getByRole("row", { name: /Ospite Auto/ })).toContainText("Confermata");

  await page.goto("/automation");
  await page.getByRole("button", { name: "Elabora eventi" }).click();
  const run = page.getByTestId("automation-run").filter({ hasText: "Prepara conferma" });
  await expect(run).toContainText("Eseguita");

  await page.goto("/housekeeping");
  await expect(page.getByRole("row", { name: /Camera da preparare \(auto\)/ })).toBeVisible();

  // Dispatching again does not duplicate the effect of the same cause.
  await page.goto("/automation");
  await page.getByRole("button", { name: "Elabora eventi" }).click();
  await page.goto("/housekeeping");
  await expect(page.getByRole("row", { name: /Camera da preparare \(auto\)/ })).toHaveCount(1);
});
