import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { findSlotProposedInText, selectOfferedSlot } from "@/lib/agent/booking-dialog";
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
  // Номер, скопированный из списка вместе со значком.
  const byKeycap = selectOfferedSlot("1️⃣", FIXED_SLOTS, "Asia/Almaty");
  assert.equal(byKeycap.kind, "matched");
  if (byKeycap.kind === "matched") assert.equal(byKeycap.slot.startsAt, FIXED_SLOTS[0].startsAt);
  assert.equal(byNumber.kind, "matched");
  assert.equal(byLabel.kind, "matched");
  if (byLabel.kind === "matched") assert.equal(byLabel.slot.startsAt, FIXED_SLOTS[1].startsAt);
});

test("естественная фраза выбора понимается, но номер зуба — нет", () => {
  const selected = selectOfferedSlot(
    "Выбираю второй вариант.",
    FIXED_SLOTS,
    "Asia/Almaty",
  );
  const dentalNumber = selectOfferedSlot(
    "У меня болит второй зуб",
    FIXED_SLOTS,
    "Asia/Almaty",
  );

  assert.equal(selected.kind, "matched");
  if (selected.kind === "matched") {
    assert.equal(selected.slot.startsAt, FIXED_SLOTS[1].startsAt);
  }
  assert.equal(dentalNumber.kind, "not_selection");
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

test("запрос записи без услуги просит выбрать услугу и не подставляет консультацию", async () => {
  const reply = await createSafeFallbackReply(PRIMARY_CLINIC_ID, "Как записаться на приём?");

  assert.equal(reply.slots, undefined);
  assert.equal(reply.handoff, false);
  assert.match(reply.text, /напишите нужную услугу/i);
  assert.match(reply.text, /Первичная консультация/);
});

test("цена отсутствующей чистки не превращается в общий прайс", async () => {
  const reply = await createSafeFallbackReply(
    PRIMARY_CLINIC_ID,
    "Сколько стоит профессиональная чистка зубов?",
  );

  assert.equal(reply.intent, "Услуга не настроена");
  assert.match(reply.text, /Не нашёл эту услугу/);
  assert.doesNotMatch(reply.text, /Актуальные цены/);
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

test("одно названное агентом время находится среди предложенных, список — нет", () => {
  const single = findSlotProposedInText(
    "🗓 Ближайшее окно: пн, 7 сент., 09:00.\nСтоимость — от 10 000 до 15 000 ₸. Подтверждаете запись на 09:00?",
    FIXED_SLOTS,
    "Asia/Almaty",
  );
  assert.equal(single?.startsAt, FIXED_SLOTS[2].startsAt);

  const list = findSlotProposedInText(
    "Есть сб в 12:00 и в 13:00. Какое время удобнее?",
    FIXED_SLOTS,
    "Asia/Almaty",
  );
  assert.equal(list, null);

  const notOffered = findSlotProposedInText("Работаем до 18:00.", FIXED_SLOTS, "Asia/Almaty");
  assert.equal(notOffered, null);
});

test("одно время у двух врачей различается по имени врача", () => {
  const sameTime: AvailableSlot[] = [
    {
      startsAt: "2026-09-12T04:00:00.000Z",
      endsAt: "2026-09-12T04:30:00.000Z",
      label: "сб, 12 сент., 09:00 — Kanagat Sauranbay, терапевт",
      staffId: "doctor_a",
      staffName: "Kanagat Sauranbay, терапевт",
    },
    {
      startsAt: "2026-09-12T04:00:00.000Z",
      endsAt: "2026-09-12T04:30:00.000Z",
      label: "сб, 12 сент., 09:00 — Алихан Сагатов, терапевт",
      staffId: "doctor_b",
      staffName: "Алихан Сагатов, терапевт",
    },
  ];
  const proposed = findSlotProposedInText(
    "Сегодня в 09:00 — Алихан Сагатов, терапевт. Подтверждаете?",
    sameTime,
    "Asia/Almaty",
  );
  assert.equal(proposed?.staffId, "doctor_b");
});

test("«да» на одно время, которое назвал агент, создаёт запись без второго вопроса", async () => {
  const conversationId = "test_single_proposal";
  const before = (await dentalRepository.listAppointments(PRIMARY_CLINIC_ID)).length;
  const offer = await processPatientMessage({
    clinicId: PRIMARY_CLINIC_ID,
    conversationId,
    patientName: "Пациент",
    patientPhone: "+70000000000",
    message: "Хочу записаться на консультацию",
  });
  const slot = offer.slots?.[1];
  assert.ok(slot);

  // Так отвечает модель: одно ближайшее время и вопрос о подтверждении, хотя
  // в черновике лежит весь список.
  await dentalRepository.addMessage(PRIMARY_CLINIC_ID, conversationId, {
    role: "agent",
    body: `🗓 Ближайшее свободное окно: ${slot.label}.\nСтоимость — 5 000 ₸. Подтверждаете запись?`,
  });

  const confirmation = await processPatientMessage({
    clinicId: PRIMARY_CLINIC_ID,
    conversationId,
    patientName: "Пациент",
    patientPhone: "+70000000000",
    message: "да",
  });

  assert.match(confirmation.text, /Запись подтверждена/);
  assert.doesNotMatch(confirmation.text, /Сначала выберите/);
  const appointments = await dentalRepository.listAppointments(PRIMARY_CLINIC_ID);
  assert.equal(appointments.length, before + 1);
  assert.ok(appointments.some((item) => item.startsAt === slot.startsAt));
});
