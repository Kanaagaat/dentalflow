/**
 * Шаблонный агент (без модели) слышит день и время из первого сообщения и
 * отвечает на языке, выбранном в настройках.
 *
 * Оба сценария пришли из проверки админки: «хочу на консультацию завтра в
 * 11:00» получало общий список с сегодняшнего вечера, а клиника с языком
 * English получала русское приветствие на английский вопрос о цене.
 */

import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import {
  describeSlotRequest,
  parseSlotDatePreference,
  parseSlotTimePreference,
} from "@/lib/agent/booking-dialog";
import { processPatientMessage } from "@/lib/agent/process-message";
import { createSafeFallbackReply } from "@/lib/agent/safe-fallback";
import { listAvailableSlots } from "@/lib/booking/slots";
import { dentalRepository } from "@/lib/data/repository";
import { PRIMARY_CLINIC_ID } from "@/lib/data/clinic";
import type { AvailableSlot } from "@/lib/domain-types";
import { installDemoClinic } from "./fixtures";

const TIME_ZONE = "Asia/Almaty";

beforeEach(() => {
  installDemoClinic();
  delete process.env.AI_GATEWAY_API_KEY;
  delete process.env.VERCEL_OIDC_TOKEN;
  delete process.env.OPENAI_API_KEY;
});

function localParts(startsAt: string) {
  const date = new Date(startsAt);
  const dateKey = new Intl.DateTimeFormat("en-CA", {
    timeZone: TIME_ZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(date);
  const time = new Intl.DateTimeFormat("en-GB", {
    timeZone: TIME_ZONE,
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(date);
  const words = new Intl.DateTimeFormat("ru-RU", {
    timeZone: TIME_ZONE,
    day: "numeric",
    month: "long",
  }).format(date);
  return { dateKey, time, words };
}

/**
 * Слот консультации не раньше чем через два дня: «сегодня» и «завтра» зависят
 * от момента запуска, а названная датой просьба — нет.
 */
async function laterConsultationSlot(): Promise<AvailableSlot> {
  const slots = await listAvailableSlots(PRIMARY_CLINIC_ID, 30, 60, undefined, {
    serviceId: "service_consultation",
  });
  const threshold = Date.now() + 2 * 24 * 60 * 60_000;
  const slot = slots.find((item) => new Date(item.startsAt).getTime() > threshold);
  assert.ok(slot, "в расписании демо-клиники должно быть свободное время");
  return slot;
}

test("день и время из сообщения разбираются на всех трёх языках", () => {
  const now = new Date("2026-09-14T10:00:00Z"); // понедельник в Алматы

  assert.deepEqual(parseSlotDatePreference("завтра в 11:00", TIME_ZONE, now), {
    dateKey: "2026-09-15",
    relativeDays: 1,
  });
  assert.deepEqual(parseSlotDatePreference("можно в пятницу?", TIME_ZONE, now), {
    dateKey: "2026-09-18",
    relativeDays: null,
  });
  assert.equal(
    parseSlotDatePreference("20 сентября", TIME_ZONE, now)?.dateKey,
    "2026-09-20",
  );
  // Прошедший день без года — это следующий год, а не запись в прошлое.
  assert.equal(parseSlotDatePreference("1 августа", TIME_ZONE, now)?.dateKey, "2027-08-01");
  assert.equal(
    parseSlotDatePreference("September 20th at 3 pm", TIME_ZONE, now)?.dateKey,
    "2026-09-20",
  );
  assert.equal(parseSlotDatePreference("ертең", TIME_ZONE, now)?.dateKey, "2026-09-15");
  assert.equal(parseSlotDatePreference("Хочу записаться на лечение", TIME_ZONE, now), null);

  assert.equal(parseSlotTimePreference("tomorrow at 3 pm")?.minStartMinute, 15 * 60);
  assert.equal(parseSlotTimePreference("11:30 pm")?.minStartMinute, 23 * 60 + 30);
  assert.equal(parseSlotTimePreference("in the evening")?.minStartMinute, 18 * 60);

  const date = parseSlotDatePreference("завтра", TIME_ZONE, now);
  const time = parseSlotTimePreference("в 11");
  assert.equal(describeSlotRequest(date, time, "ru"), "завтра в 11:00");
  assert.equal(describeSlotRequest(date, time, "en"), "tomorrow at 11:00");
  assert.equal(describeSlotRequest(date, time, "kk"), "ертең сағат 11:00");
});

test("первое сообщение с датой и временем предлагает именно это время", async () => {
  const slot = await laterConsultationSlot();
  const { dateKey, time, words } = localParts(slot.startsAt);

  const reply = await createSafeFallbackReply(
    PRIMARY_CLINIC_ID,
    `Хочу записаться на консультацию ${words} в ${time}`,
  );

  assert.equal(reply.slots?.[0]?.startsAt, slot.startsAt, reply.text);
  assert.equal(reply.slots?.length, 1);
  assert.match(reply.text, new RegExp(`${words} в ${time} есть свободное время`, "i"));
  assert.equal(localParts(reply.slots[0].startsAt).dateKey, dateKey);
});

test("занятое названное время: честно говорим и предлагаем тот же день", async () => {
  const slot = await laterConsultationSlot();
  const { dateKey, time, words } = localParts(slot.startsAt);
  await dentalRepository.createAppointment(PRIMARY_CLINIC_ID, {
    patientName: "Другой пациент",
    patientPhone: "+7 700 555 11 22",
    serviceId: "service_consultation",
    startsAt: slot.startsAt,
    endsAt: slot.endsAt,
    staffId: null,
    source: "admin",
  });

  const reply = await createSafeFallbackReply(
    PRIMARY_CLINIC_ID,
    `Хочу записаться на консультацию ${words} в ${time}`,
  );

  assert.ok(reply.slots?.length, reply.text);
  assert.match(reply.text, /время занято/);
  assert.equal(reply.slots.some((item) => item.startsAt === slot.startsAt), false);
  assert.ok(
    reply.slots.every((item) => localParts(item.startsAt).dateKey === dateKey),
    "варианты должны быть из названного дня",
  );
});

test("при языке English шаблонный агент отвечает по-английски", async () => {
  await dentalRepository.updateAgentSettings(PRIMARY_CLINIC_ID, { language: "en" });

  const price = await createSafeFallbackReply(
    PRIMARY_CLINIC_ID,
    "Hello, how much is a consultation?",
  );
  assert.equal(price.intent, "Первичная консультация");
  assert.match(price.text, /Первичная консультация — 5\s000 ₸/);
  assert.match(price.text, /Would you like me to find a free time\?/);

  const list = await createSafeFallbackReply(PRIMARY_CLINIC_ID, "What services do you offer?");
  assert.equal(list.intent, "Список услуг");
  assert.match(list.text, /We currently offer/);
  assert.match(list.text, /from 18\s000 to 35\s000 ₸/);

  // Приветствие в настройках написано по-русски — английскому пациенту уходит
  // встроенное английское, а не русский текст.
  const hello = await createSafeFallbackReply(PRIMARY_CLINIC_ID, "Hi there");
  assert.doesNotMatch(hello.text, /\p{Script=Cyrillic}/u);
  assert.match(hello.text, /virtual administrator/);

  const human = await createSafeFallbackReply(PRIMARY_CLINIC_ID, "I want to talk to a human");
  assert.equal(human.handoff, true);
  assert.match(human.text, /administrator/);
});

test("English: запись от просьбы до подтверждения проходит на английском", async () => {
  await dentalRepository.updateAgentSettings(PRIMARY_CLINIC_ID, { language: "en" });
  const conversationId = "english_booking";
  const send = (message: string) =>
    processPatientMessage({
      clinicId: PRIMARY_CLINIC_ID,
      conversationId,
      patientName: "John Smith",
      patientPhone: "+7 700 123 45 67",
      message,
      runtimeMode: "automatic",
    });

  const offer = await send("I'd like to book a consultation");
  assert.ok(offer.slots?.length, offer.text);
  assert.match(offer.text, /Reply with the number/);
  assert.match(offer.slots[0].label, /^[A-Z][a-z]{2} \d{1,2} [A-Z][a-z]+, \d{2}:\d{2}$/);

  const check = await send("1");
  assert.match(check.text, /Please check your booking/);
  assert.match(check.text, /Reply «yes» or «no»/);

  const before = (await dentalRepository.listAppointments(PRIMARY_CLINIC_ID)).length;
  const confirmed = await send("Yes!");
  assert.match(confirmed.text, /Your appointment is confirmed/);
  assert.equal((await dentalRepository.listAppointments(PRIMARY_CLINIC_ID)).length, before + 1);
});

test("«Русский и казахский» по-прежнему выбирает язык по сообщению пациента", async () => {
  const russian = await createSafeFallbackReply(PRIMARY_CLINIC_ID, "Какие у вас услуги?");
  assert.match(russian.text, /Сейчас доступны/);
  const kazakh = await createSafeFallbackReply(PRIMARY_CLINIC_ID, "Қандай қызметтер бар?");
  assert.match(kazakh.text, /қызметтер қолжетімді/);
});
