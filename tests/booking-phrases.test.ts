/**
 * Разбор дат, времени и выбора варианта из слов пациента.
 *
 * Найдено аудитом: «запишите на 15.10» искало приём в 15:10, «в 2026 году»
 * становилось временем 20:26, «Запишите меня…» не считалось просьбой о записи,
 * а «давайте на самое позднее» после списка вариантов не выбирало ничего.
 */

import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import {
  parseSlotDatePreference,
  parseSlotTimePreference,
  selectOfferedSlot,
} from "@/lib/agent/booking-dialog";
import { isBookingRequest, processPatientMessage } from "@/lib/agent/process-message";
import { PRIMARY_CLINIC_ID } from "@/lib/data/clinic";
import type { AvailableSlot } from "@/lib/domain-types";
import { installDemoClinic } from "./fixtures";

const TIME_ZONE = "Asia/Almaty";

beforeEach(() => {
  installDemoClinic();
  delete process.env.OPENAI_API_KEY;
  delete process.env.AI_GATEWAY_API_KEY;
  delete process.env.VERCEL_OIDC_TOKEN;
});

test("«15.10» без предлога — дата, а не время 15:10", () => {
  for (const message of ["Запишите на 15.10", "на 15.10 есть время?", "15.10.2026 в 10:00"]) {
    const date = parseSlotDatePreference(message, TIME_ZONE);
    assert.equal(date?.dateKey.slice(5), "10-15", message);
  }
  assert.equal(parseSlotTimePreference("Запишите на 15.10"), null);
  assert.equal(parseSlotTimePreference("15.10.2026 в 10:00")?.label, "в 10:00");
});

test("время через точку и точку с запятой по-прежнему время", () => {
  assert.equal(parseSlotTimePreference("в 15.10")?.label, "в 15:10");
  assert.equal(parseSlotTimePreference("можно 19.00?")?.label, "в 19:00");
  assert.equal(parseSlotTimePreference("давайте 9.30")?.label, "в 09:30");
  assert.equal(parseSlotTimePreference("19;00")?.label, "в 19:00");
  assert.equal(parseSlotTimePreference("1900")?.label, "в 19:00");
});

test("год и сумма не становятся временем", () => {
  assert.equal(parseSlotTimePreference("я был у вас в 2026 году"), null);
  assert.equal(parseSlotTimePreference("а за 1500 тенге можно?"), null);
  assert.equal(parseSlotTimePreference("стоит 2000 тг?"), null);
});

test("«Запишите меня…» — просьба о записи, и агент сразу предлагает время", async () => {
  assert.equal(isBookingRequest("Запишите меня на лечение кариеса"), true);
  assert.equal(isBookingRequest("запишите на консультацию"), true);
  // Перенос и отмена по-прежнему не считаются новой записью.
  assert.equal(isBookingRequest("перезапишите меня на другой день"), false);

  const reply = await processPatientMessage({
    clinicId: PRIMARY_CLINIC_ID,
    conversationId: "test_imperative_booking",
    patientName: "Пациент",
    patientPhone: "+70000000000",
    message: "Запишите меня на лечение кариеса",
  });
  assert.ok(reply.slots?.length, "предложены варианты времени");
  assert.match(reply.intent, /Лечение кариеса/);
});

const SLOTS: AvailableSlot[] = [
  { startsAt: "2030-09-06T04:00:00.000Z", endsAt: "2030-09-06T04:30:00.000Z", label: "пт, 6 сент., 09:00" },
  { startsAt: "2030-09-06T06:00:00.000Z", endsAt: "2030-09-06T06:30:00.000Z", label: "пт, 6 сент., 11:00" },
  { startsAt: "2030-09-06T11:00:00.000Z", endsAt: "2030-09-06T11:30:00.000Z", label: "пт, 6 сент., 16:00" },
];

test("«самое позднее» и «самое раннее» выбирают край списка", () => {
  const latest = selectOfferedSlot("давайте на самое позднее", SLOTS, TIME_ZONE);
  assert.equal(latest.kind, "matched");
  assert.equal(latest.kind === "matched" && latest.slot.startsAt, SLOTS[2].startsAt);

  const earliest = selectOfferedSlot("самое раннее", SLOTS.toReversed(), TIME_ZONE);
  assert.equal(earliest.kind === "matched" && earliest.slot.startsAt, SLOTS[0].startsAt);
});
