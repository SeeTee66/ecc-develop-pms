/**
 * Group blocks / allotment (T3.7, FR-10-03/04, QA-03).
 * A block holds inventory through ordinary room_date_blocks rows; pickup moves
 * a room-night from the block to a confirmed reservation without double counting.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { bootApp, shutdownApp, type TestApp } from "./app";
import { ApiClient, isoDateFromNow } from "./index";

const FROM = isoDateFromNow(40);
const MID = isoDateFromNow(41);
const MID2 = isoDateFromNow(42);
const TO = isoDateFromNow(43);

describe("group blocks / allotment (T3.7)", () => {
  let testApp: TestApp;
  let admin: ApiClient;
  let other: ApiClient;
  let roomA: string;
  let roomB: string;
  let roomC: string;
  let blockId: string;

  beforeAll(async () => {
    testApp = await bootApp();
    admin = new ApiClient(testApp.baseUrl);
    const tenant = await admin.createTenant({
      name: "Hotel Gruppi",
      timezone: "Europe/Rome",
      adminEmail: "gruppi@e2e.test",
      adminPassword: "supersecret1",
      adminName: "Gruppi Admin"
    });
    admin.setToken(tenant.data.token);

    roomA = (await admin.createRoom({ name: "Singola Gruppo A", baseRate: { amount: 8000, currency: "EUR" } })).data.id;
    roomB = (await admin.createRoom({ name: "Doppia Gruppo B", baseRate: { amount: 9000, currency: "EUR" } })).data.id;
    roomC = (await admin.createRoom({ name: "Suite Gruppo C", baseRate: { amount: 15000, currency: "EUR" } })).data.id;

    other = new ApiClient(testApp.baseUrl);
    const t2 = await other.createTenant({
      name: "Hotel Gruppi B",
      timezone: "Europe/Rome",
      adminEmail: "gruppi-b@e2e.test",
      adminPassword: "supersecret1",
      adminName: "B Admin"
    });
    other.setToken(t2.data.token);
  }, 240_000);

  afterAll(async () => {
    await shutdownApp(testApp);
  }, 120_000);

  it("creates a contract that removes the held rooms from sale", async () => {
    const created = await admin.createGroup({
      name: "Convegno Alfa",
      companyName: "Alfa Srl",
      contactName: "Sig. Rossi",
      checkIn: FROM,
      checkOut: TO,
      cutoffDate: isoDateFromNow(39),
      roomIds: [roomA, roomB],
      rate: { amount: 9000, currency: "EUR" },
      currency: "EUR"
    });
    expect(created.status).toBe(201);
    expect(created.data.status).toBe("open");
    expect(created.data.roomNights).toBe(6);
    expect(created.data.rooms).toHaveLength(2);
    expect(created.data.pickup.reservations).toBe(0);
    blockId = created.data.id;

    const availability = await admin.queryAvailability(FROM, TO);
    const held = availability.data.rooms.filter((r) => r.roomId === roomA || r.roomId === roomB);
    expect(held.every((r) => r.sellable === false && r.reason === "blocked")).toBe(true);

    const free = availability.data.rooms.find((r) => r.roomId === roomC);
    expect(free?.sellable).toBe(true);

    const planning = await admin.getPlanning(FROM, TO);
    const gridRoom = planning.data.rooms.find((r) => r.roomId === roomA);
    expect(gridRoom?.cells.every((c) => c.status === "blocked")).toBe(true);
  });

  it("refuses a second block on the same room-nights", async () => {
    const overlap = await admin.createGroup({
      name: "Convegno Beta",
      checkIn: FROM,
      checkOut: TO,
      roomIds: [roomA],
      currency: "EUR"
    });
    expect(overlap.status).toBe(409);
    expect(ApiClient.errorOf(overlap).code).toBe("GROUP_BLOCK_OVERLAP");
  });

  it("picks a room up for the whole stay at the contract rate (no double count)", async () => {
    const picked = await admin.pickupGroup(blockId, { roomId: roomA, checkIn: FROM, checkOut: TO, guestName: "Mario Gruppo" });
    expect(picked.status).toBe(201);
    expect(picked.data.reservations).toHaveLength(1);
    const reservation = picked.data.reservations[0]!;
    expect(reservation.checkIn).toBe(FROM);
    expect(picked.data.block.pickup).toEqual({ reservations: 1, roomNights: 3 });
    expect(picked.data.block.roomNights).toBe(3);
    expect(picked.data.block.rooms.map((r) => r.roomId)).toEqual([roomB]);

    const full = await admin.getReservation(reservation.id);
    expect(full.data.state).toBe("confirmed");
    expect(full.data.price?.total.amount).toBe(27000); // 3 nights × 9000 contract rate

    const price = await admin.getReservationPrice(reservation.id);
    expect(price.data.nights.map((n) => n.amount.amount)).toEqual([9000, 9000, 9000]);

    const availability = await admin.queryAvailability(FROM, TO);
    expect(availability.data.rooms.find((r) => r.roomId === roomA)?.reason).toBe("booked");
    expect(availability.data.rooms.find((r) => r.roomId === roomB)?.reason).toBe("blocked");
  });

  it("splits a held segment when only the middle night is picked up", async () => {
    const picked = await admin.pickupGroup(blockId, { roomId: roomB, checkIn: MID, checkOut: MID2, guestName: "Luisa Gruppo" });
    expect(picked.status).toBe(201);
    expect(picked.data.block.roomNights).toBe(2);
    expect(picked.data.block.rooms.filter((r) => r.roomId === roomB)).toHaveLength(2);

    // The picked night is sold; the nights on either side are still held.
    const middle = await admin.queryAvailability(MID, MID2);
    expect(middle.data.rooms.find((r) => r.roomId === roomB)?.reason).toBe("booked");
    const head = await admin.queryAvailability(FROM, MID);
    expect(head.data.rooms.find((r) => r.roomId === roomB)?.sellable).toBe(false);
    const tail = await admin.queryAvailability(MID2, TO);
    expect(tail.data.rooms.find((r) => r.roomId === roomB)?.sellable).toBe(false);
  });

  it("rejects a pickup outside the block or for a room it does not hold", async () => {
    const outside = await admin.pickupGroup(blockId, { roomId: roomB, checkIn: isoDateFromNow(39), checkOut: MID, guestName: "Fuori Range" });
    expect(outside.status).toBe(409);
    expect(ApiClient.errorOf(outside).code).toBe("GROUP_PICKUP_OUT_OF_RANGE");

    const foreignRoom = await admin.pickupGroup(blockId, { roomId: roomC, checkIn: FROM, checkOut: TO, guestName: "Camera Estranea" });
    expect(foreignRoom.status).toBe(409);
    expect(ApiClient.errorOf(foreignRoom).code).toBe("GROUP_ROOM_NOT_IN_BLOCK");
  });

  it("releases the residual nights but keeps the picked reservations", async () => {
    const released = await admin.releaseGroup(blockId, "cutoff raggiunto");
    expect(released.status).toBe(201);
    expect(released.data.status).toBe("released");
    expect(released.data.roomNights).toBe(0);
    expect(released.data.pickup).toEqual({ reservations: 2, roomNights: 4 });

    const availability = await admin.queryAvailability(FROM, TO);
    expect(availability.data.rooms.find((r) => r.roomId === roomB)?.reason).toBe("booked");
    const releasedHead = await admin.queryAvailability(FROM, MID);
    expect(releasedHead.data.rooms.find((r) => r.roomId === roomB)?.sellable).toBe(true);
    expect(availability.data.rooms.find((r) => r.roomId === roomA)?.reason).toBe("booked");

    const afterRelease = await admin.pickupGroup(blockId, { roomId: roomB, checkIn: MID, checkOut: MID2, guestName: "Troppo Tardi" });
    expect(afterRelease.status).toBe(409);
    expect(ApiClient.errorOf(afterRelease).code).toBe("GROUP_BLOCK_RELEASED");
  });

  it("consumes a whole rooming list in one call and refuses a duplicate room", async () => {
    const block = await admin.createGroup({
      name: "Matrimonio Gamma",
      checkIn: isoDateFromNow(60),
      checkOut: isoDateFromNow(62),
      roomIds: [roomA, roomC],
      currency: "EUR"
    });
    expect(block.status).toBe(201);

    const duplicate = await admin.groupRoomingList(block.data.id, [
      { roomId: roomA, guestName: "Uno" },
      { roomId: roomA, guestName: "Due" }
    ]);
    expect(duplicate.status).toBe(409);
    expect(ApiClient.errorOf(duplicate).code).toBe("GROUP_ROOM_DUPLICATE");

    const list = await admin.groupRoomingList(block.data.id, [
      { roomId: roomA, guestName: "Anna Gamma", guestEmail: "anna.gamma@example.com" },
      { roomId: roomC, guestName: "Bruno Gamma" }
    ]);
    expect(list.status).toBe(201);
    expect(list.data.reservations).toHaveLength(2);
    expect(list.data.block.roomNights).toBe(0);
    expect(list.data.block.pickup).toEqual({ reservations: 2, roomNights: 4 });

    const again = await admin.groupRoomingList(block.data.id, [{ roomId: roomA, guestName: "Terzo" }]);
    expect(again.status).toBe(409);
    expect(ApiClient.errorOf(again).code).toBe("GROUP_ROOM_NOT_IN_BLOCK");
  });

  it("refuses pickup after the cutoff date", async () => {
    const block = await admin.createGroup({
      name: "Cutoff Delta",
      checkIn: isoDateFromNow(-2),
      checkOut: isoDateFromNow(3),
      cutoffDate: isoDateFromNow(-1),
      roomIds: [roomB],
      currency: "EUR"
    });
    expect(block.status).toBe(201);

    const late = await admin.pickupGroup(block.data.id, {
      roomId: roomB,
      checkIn: isoDateFromNow(1),
      checkOut: isoDateFromNow(2),
      guestName: "Dopo Cutoff"
    });
    expect(late.status).toBe(409);
    expect(ApiClient.errorOf(late).code).toBe("GROUP_CUTOFF_PASSED");
  });

  it("keeps contracts apart per tenant", async () => {
    const foreign = await other.listGroups();
    expect(foreign.status).toBe(200);
    expect(foreign.data).toEqual([]);

    const direct = await other.getGroup(blockId);
    expect(direct.status).toBe(404);
  });
});
