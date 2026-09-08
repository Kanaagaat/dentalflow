import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { selectOfferedSlot } from "@/lib/agent/booking-dialog";
import { processPatientMessage } from "@/lib/agent/process-message";
import { createSafeFallbackReply } from "@/lib/agent/safe-fallback";
import { dentalRepository } from "@/lib/data/repository";
import { PRIMARY_CLINIC_ID } from "@/lib/data/clinic";
import type { AvailableSlot } from "@/lib/domain-types";
import { installDemoClinic } from "./fixtures";

const FIXED_SLOTS: AvailableSlot[] = [
  {
    startsAt: "2026-09-05T07:00:00.000Z",
    endsAt: "2026-09-05T07:30:00.000Z",
    label: "сб, 5 сент., 12:00",
  },
  {
    startsAt: "2026-09-05T08:00:00.000Z",
    endsAt: "2026-09-05T08:30:00.000Z",
    label: "сб, 5 сент., 13:00",
  },
  {
    startsAt: "2026-09-07T04:00:00.000Z",
    endsAt: "2026-09-07T04:30:00.000Z",
    label: "пн, 7 сент., 09:00",
  },
];

beforeEach(() => {
  installDemoClinic();
  delete process.env.AI_GATEWAY_API_KEY;
  delete process.env.VERCEL_OIDC_TOKEN;
});

test("разговорная фраза «сб в 12:00» выбирает только предложенный слот", () => {
  const result = selectOfferedSlot(
    "сб в 12:00",
    FIXED_SLOTS,
    "Asia/Almaty",
    new Date("2026-09-04T10:00:00.000Z"),
  );
  assert.equal(result.kind, "matched");
  if (result.kind === "matched") {
    assert.equal(result.slot.startsAt, FIXED_SLOTS[0].startsAt);
  }
});

test("номер и подпись варианта понимаются без LLM", () => {
  const byNumber = selectOfferedSlot("первый", FIXED_SLOTS, "Asia/Almaty");
  const byLabel = selectOfferedSlot(FIXED_SLOTS[1].label, FIXED_SLOTS, "Asia/Almaty");
  assert.equal(byNumber.kind, "matched");
  assert.equal(byLabel.kind, "matched");
  if (byLabel.kind === "matched") assert.equal(byLabel.slot.startsAt, FIXED_SLOTS[1].startsAt);
});

test("непредложенное время не превращается в запись", () => {
  const result = selectOfferedSlot("сб в 18:00", FIXED_SLOTS, "Asia/Almaty");
  assert.equal(result.kind, "not_found");
});

test("безопасный режим показывает цены по запросу во множественном числе", async () => {
  const reply = await createSafeFallbackReply(PRIMARY_CLINIC_ID, "хочу узнать цены на услуги");
  assert.match(reply.text, /Актуальные цены/);
  assert.match(reply.text, /Первичная консультация — 5\s000 ₸/);
  assert.match(reply.text, /Лечение кариеса — от 18\s000 до 35\s000 ₸/);
});

test("короткий выбор слота требует подтверждения, а «ага» создаёт запись", async () => {
  const conversationId = "test_informal_booking";
  const before = (await dentalRepository.listAppointments(PRIMARY_CLINIC_ID)).length;
  const offer = await processPatientMessage({
    clinicId: PRIMARY_CLINIC_ID,
    conversationId,
    patientName: "Пациент",
    patientPhone: "+70000000000",
    message: "Можно записаться?",
  });
  const slot = offer.slots?.[0];
  assert.ok(slot);

  const clinic = await dentalRepository.getClinic(PRIMARY_CLINIC_ID);
  const date = new Date(slot.startsAt);
  const weekday = new Intl.DateTimeFormat("ru-RU", {
    timeZone: clinic.timezone,
    weekday: "short",
  }).format(date).replace(".", "");
  const time = new Intl.DateTimeFormat("ru-RU", {
    timeZone: clinic.timezone,
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(date);

  const selection = await processPatientMessage({
    clinicId: PRIMARY_CLINIC_ID,
    conversationId,
    patientName: "Пациент",
    patientPhone: "+70000000000",
    message: `${weekday} в ${time}`,
  });
  assert.match(selection.text, /Подтверждаете запись/);
  assert.equal((await dentalRepository.listAppointments(PRIMARY_CLINIC_ID)).length, before);

  const confirmation = await processPatientMessage({
    clinicId: PRIMARY_CLINIC_ID,
    conversationId,
    patientName: "Пациент",
    patientPhone: "+70000000000",
    message: "ага",
  });
  assert.match(confirmation.text, /Запись подтверждена/);
  assert.match(confirmation.text, /Первичная консультация/);
  assert.equal((await dentalRepository.listAppointments(PRIMARY_CLINIC_ID)).length, before + 1);
  assert.equal(
    (await dentalRepository.getConversation(PRIMARY_CLINIC_ID, conversationId))?.bookingDraft,
    null,
  );
});

test("смена темы сбрасывает выбранный слот перед поздним «да»", async () => {
  const conversationId = "test_interrupted_confirmation";
  const before = (await dentalRepository.listAppointments(PRIMARY_CLINIC_ID)).length;
  const offer = await processPatientMessage({
    clinicId: PRIMARY_CLINIC_ID,
    conversationId,
    patientName: "Пациент",
    patientPhone: "+70000000000",
    message: "Хочу записаться на консультацию",
  });
  assert.ok(offer.slots?.[0]);

  await processPatientMessage({
    clinicId: PRIMARY_CLINIC_ID,
    conversationId,
    patientName: "Пациент",
    patientPhone: "+70000000000",
    message: "первый",
  });
  await processPatientMessage({
    clinicId: PRIMARY_CLINIC_ID,
    conversationId,
    patientName: "Пациент",
    patientPhone: "+70000000000",
    message: "а какие вообще цены?",
  });
  const lateYes = await processPatientMessage({
    clinicId: PRIMARY_CLINIC_ID,
    conversationId,
    patientName: "Пациент",
    patientPhone: "+70000000000",
    message: "да",
  });

  assert.doesNotMatch(lateYes.text, /Запись подтверждена/);
  assert.match(lateYes.text, /Сначала выберите/);
  assert.equal((await dentalRepository.listAppointments(PRIMARY_CLINIC_ID)).length, before);
});
