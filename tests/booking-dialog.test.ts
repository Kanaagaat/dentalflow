import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import {
  describePastThisWeekNote,
  findSlotProposedInText,
  parseSlotDatePreference,
  parseSlotTimePreference,
  selectOfferedSlot,
} from "@/lib/agent/booking-dialog";
import { isBookingRequest, processPatientMessage, recentHistory } from "@/lib/agent/process-message";
import { createSafeFallbackReply, formatPrice } from "@/lib/agent/safe-fallback";
import { listAvailableSlots } from "@/lib/booking/slots";
import { dentalRepository } from "@/lib/data/repository";
import { PRIMARY_CLINIC_ID } from "@/lib/data/clinic";
import type { AvailableSlot, DentalService, Message } from "@/lib/domain-types";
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

test("время с точкой с запятой и без разделителя распознаётся одинаково", () => {
  const eveningSlot: AvailableSlot = {
    startsAt: "2026-09-05T14:00:00.000Z",
    endsAt: "2026-09-05T14:30:00.000Z",
    label: "сб, 5 сент., 19:00",
  };

  for (const message of ["19:00", "19;00", "19.00", "1900"]) {
    const result = selectOfferedSlot(message, [eveningSlot], "Asia/Almaty");
    assert.equal(result.kind, "matched", message);
  }
});

test("пожелания по части дня превращаются в границы поиска", () => {
  assert.deepEqual(parseSlotTimePreference("Тот же день, но под вечер"), {
    minStartMinute: 18 * 60,
    maxStartMinute: 23 * 60 + 59,
    label: "вечером",
  });
  assert.deepEqual(parseSlotTimePreference("Утром"), {
    minStartMinute: 0,
    maxStartMinute: 11 * 60 + 59,
    label: "утром",
  });
  assert.deepEqual(parseSlotTimePreference("19;00 ?"), {
    minStartMinute: 19 * 60,
    maxStartMinute: 19 * 60,
    label: "в 19:00",
  });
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

test("основной обработчик не позволяет модели угадать услугу записи", async () => {
  process.env.AI_GATEWAY_API_KEY = "test-key";
  const reply = await processPatientMessage({
    clinicId: PRIMARY_CLINIC_ID,
    conversationId: "test_generic_booking",
    patientName: "Пациент",
    patientPhone: "+70000000000",
    message: "Хочу записаться",
  });

  assert.equal(reply.intent, "Выбор услуги для записи");
  assert.equal(reply.slots, undefined);
  assert.match(reply.text, /напишите нужную услугу/i);
});

test("запрос записи с услугой всегда создаёт черновик даже при настроенной модели", async () => {
  process.env.AI_GATEWAY_API_KEY = "test-key";
  const reply = await processPatientMessage({
    clinicId: PRIMARY_CLINIC_ID,
    conversationId: "test_deterministic_booking",
    patientName: "Пациент",
    patientPhone: "+70000000000",
    message: "Хочу записаться на консультацию",
  });

  assert.ok(reply.slots?.[0]);
  assert.equal(reply.handoff, false);
  assert.match(reply.text, /номер подходящего варианта/i);
  const conversation = await dentalRepository.getConversation(
    PRIMARY_CLINIC_ID,
    "test_deterministic_booking",
  );
  assert.equal(conversation?.bookingDraft?.serviceId, "service_consultation");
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
    message: "Можно записаться на консультацию?",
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

test("уточнение «под вечер» ищет заново в тот же день", async () => {
  const conversationId = "test_evening_preference";
  const offer = await processPatientMessage({
    clinicId: PRIMARY_CLINIC_ID,
    conversationId,
    patientName: "Пациент",
    patientPhone: "+70000000000",
    message: "Хочу записаться на консультацию",
  });
  assert.ok(offer.slots?.[0]);

  const firstDate = new Date(offer.slots[0].startsAt);
  const dateKey = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Almaty",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(firstDate);
  const weekday = new Date(`${dateKey}T12:00:00Z`).getUTCDay();
  const rule = (await dentalRepository.listAvailability(PRIMARY_CLINIC_ID)).find(
    (item) => item.dayOfWeek === weekday,
  );
  assert.ok(rule);
  await dentalRepository.updateAvailability(PRIMARY_CLINIC_ID, rule.id, {
    endTime: "23:00",
  });

  const evening = await processPatientMessage({
    clinicId: PRIMARY_CLINIC_ID,
    conversationId,
    patientName: "Пациент",
    patientPhone: "+70000000000",
    message: "Тот же день, но под вечер",
  });

  assert.ok(evening.slots?.length);
  assert.match(evening.text, /вечером/i);
  assert.equal(
    evening.slots.every((slot) => Number(new Intl.DateTimeFormat("en-GB", {
      timeZone: "Asia/Almaty",
      hour: "2-digit",
      hourCycle: "h23",
    }).format(new Date(slot.startsAt))) >= 18),
    true,
  );
});

test("просроченный черновик не предлагает старую услугу после приветствия", async () => {
  const conversationId = "test_expired_booking_draft";
  await dentalRepository.ensureConversation(
    PRIMARY_CLINIC_ID,
    conversationId,
    "Пациент",
    "+70000000000",
  );
  await dentalRepository.setBookingDraft(PRIMARY_CLINIC_ID, conversationId, {
    serviceId: "service_therapy",
    offeredSlots: FIXED_SLOTS,
    selectedStartsAt: null,
    rescheduleAppointmentId: null,
  });
  const stored = globalThis.dentalFlowStore?.conversations.find(
    (item) => item.id === conversationId,
  );
  assert.ok(stored?.bookingDraft);
  stored.bookingDraft.updatedAt = new Date(Date.now() - 3 * 60 * 60_000).toISOString();

  const reply = await processPatientMessage({
    clinicId: PRIMARY_CLINIC_ID,
    conversationId,
    patientName: "Пациент",
    patientPhone: "+70000000000",
    message: "Привет",
  });

  assert.doesNotMatch(reply.text, /кариес|чистк/i);
  assert.equal(
    (await dentalRepository.getConversation(PRIMARY_CLINIC_ID, conversationId))?.bookingDraft,
    null,
  );
});

test("история модели начинается заново после длительной паузы", () => {
  const now = Date.now();
  const messages: Message[] = [
    {
      id: "old",
      clinicId: PRIMARY_CLINIC_ID,
      conversationId: "history_gap",
      role: "patient",
      body: "Хочу чистку зубов",
      createdAt: new Date(now - 9 * 60 * 60_000).toISOString(),
    },
    {
      id: "current",
      clinicId: PRIMARY_CLINIC_ID,
      conversationId: "history_gap",
      role: "patient",
      body: "Привет",
      createdAt: new Date(now).toISOString(),
    },
  ];

  assert.deepEqual(recentHistory(messages).map((item) => item.id), ["current"]);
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

/**
 * Регресс на баг из ревью 2026-09-17: «Да, записывайте меня на среду в
 * 16:00...» называло НОВОЕ время (не входящее в уже предложенные) вместе с
 * подтверждением в одном сообщении — и запись не создавалась, потому что
 * ветка уточнения по времени всегда показывала список, не доходя до
 * проверки `confirms`.
 */
async function laterConsultationSlots(count: number): Promise<AvailableSlot[]> {
  return listAvailableSlots(PRIMARY_CLINIC_ID, 30, count, undefined, {
    serviceId: "service_consultation",
  });
}

function localWeekdayAndTime(startsAt: string, timeZone: string): { weekday: string; time: string } {
  const date = new Date(startsAt);
  return {
    weekday: new Intl.DateTimeFormat("ru-RU", { timeZone, weekday: "short" })
      .format(date)
      .replace(".", ""),
    time: new Intl.DateTimeFormat("ru-RU", {
      timeZone,
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    }).format(date),
  };
}

test("подтверждение с новым временем и данными пациента в одном сообщении создаёт запись (баг-1)", async () => {
  const conversationId = "test_confirm_with_new_time_and_identity";
  const offer = await processPatientMessage({
    clinicId: PRIMARY_CLINIC_ID,
    conversationId,
    patientName: "Пациент",
    patientPhone: "+70000000000",
    message: "Хочу записаться на консультацию",
  });
  assert.ok(offer.slots?.length);

  const clinic = await dentalRepository.getClinic(PRIMARY_CLINIC_ID);
  const upcoming = await laterConsultationSlots(10);
  // Время за пределами первых пяти предложенных вариантов: то, что пациент
  // называет сам, а не то, что уже было у него на экране.
  const target = upcoming[6] ?? upcoming.at(-1);
  assert.ok(target);
  assert.ok(!offer.slots!.some((slot) => slot.startsAt === target.startsAt));
  const { weekday, time } = localWeekdayAndTime(target.startsAt, clinic.timezone);

  const before = (await dentalRepository.listAppointments(PRIMARY_CLINIC_ID)).length;
  const confirmation = await processPatientMessage({
    clinicId: PRIMARY_CLINIC_ID,
    conversationId,
    patientName: "Пациент",
    patientPhone: "+70000000000",
    message: `Да, записывайте меня на ${weekday} в ${time}. Меня зовут Анна, номер телефона +7 777 123 45 67`,
  });

  assert.match(confirmation.text, /Запись подтверждена/);
  // Баг-4б: данные другого человека не пропадают молча.
  assert.match(confirmation.text, /Записать могу только на этот номер WhatsApp/);
  const appointments = await dentalRepository.listAppointments(PRIMARY_CLINIC_ID);
  assert.equal(appointments.length, before + 1);
  assert.ok(appointments.some((item) => item.startsAt === target.startsAt));
});

test("уточняющий вопрос с новым временем не бронирует сразу, но «да» после него — бронирует", async () => {
  const conversationId = "test_question_does_not_book";
  const offer = await processPatientMessage({
    clinicId: PRIMARY_CLINIC_ID,
    conversationId,
    patientName: "Пациент",
    patientPhone: "+70000000000",
    message: "Хочу записаться на консультацию",
  });
  assert.ok(offer.slots?.length);

  const clinic = await dentalRepository.getClinic(PRIMARY_CLINIC_ID);
  const upcoming = await laterConsultationSlots(10);
  const target = upcoming[6] ?? upcoming.at(-1);
  assert.ok(target);
  const { weekday, time } = localWeekdayAndTime(target.startsAt, clinic.timezone);

  const before = (await dentalRepository.listAppointments(PRIMARY_CLINIC_ID)).length;
  const asked = await processPatientMessage({
    clinicId: PRIMARY_CLINIC_ID,
    conversationId,
    patientName: "Пациент",
    patientPhone: "+70000000000",
    message: `Ок, а есть в ${weekday} в ${time}?`,
  });
  assert.doesNotMatch(asked.text, /Запись подтверждена/);
  assert.match(asked.text, /Подтверждаете запись/);
  assert.equal((await dentalRepository.listAppointments(PRIMARY_CLINIC_ID)).length, before);

  const confirmed = await processPatientMessage({
    clinicId: PRIMARY_CLINIC_ID,
    conversationId,
    patientName: "Пациент",
    patientPhone: "+70000000000",
    message: "да",
  });
  assert.match(confirmed.text, /Запись подтверждена/);
  const appointments = await dentalRepository.listAppointments(PRIMARY_CLINIC_ID);
  assert.equal(appointments.length, before + 1);
  assert.ok(appointments.some((item) => item.startsAt === target.startsAt));
});

test("цена «от X» без верхней границы не превращается в «после осмотра» (баг-2)", () => {
  const openRangeService: DentalService = {
    id: "svc_open_range",
    clinicId: PRIMARY_CLINIC_ID,
    name: "Имплантация",
    aliases: [],
    description: "",
    priceType: "range",
    priceFrom: 150_000,
    priceTo: null,
    durationMinutes: 60,
    isActive: true,
    referral: null,
  };
  assert.match(formatPrice(openRangeService, "ru"), /^от 150\s000 ₸$/);
  assert.doesNotMatch(formatPrice(openRangeService, "ru"), /после осмотра/);
  assert.doesNotMatch(formatPrice(openRangeService, "en"), /examination/);
});

test("вопрос о процедуре со словом «запис*» внутри не перехватывается до LLM (баг-3)", () => {
  assert.equal(
    isBookingRequest("А сколько длится процедура и нужно ли сначала записываться на консультацию?"),
    false,
  );
  assert.equal(isBookingRequest("Хочу записаться на консультацию"), true);
  assert.equal(isBookingRequest("Можно записаться на завтра?"), true);
  assert.equal(isBookingRequest("Хочу записаться, пожалуйста"), true);
});

test("«на этой неделе» + прошедший день недели поясняется явно, а не молча сдвигается (баг-4а)", () => {
  const now = new Date("2026-09-17T05:00:00.000Z"); // четверг в Алматы
  const pref = parseSlotDatePreference("Есть время во вторник на этой неделе?", "Asia/Almaty", now);
  assert.equal(pref?.dateKey, "2026-09-22");
  assert.equal(pref?.pastThisWeek, true);
  assert.match(describePastThisWeekNote(pref, "ru"), /уже прошёл/);

  // Без «на этой неделе» перенос на следующую неделю не требует пояснения.
  const plain = parseSlotDatePreference("Есть время во вторник?", "Asia/Almaty", now);
  assert.equal(plain?.pastThisWeek, undefined);
  assert.equal(describePastThisWeekNote(plain, "ru"), "");
});
