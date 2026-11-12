/**
 * Меньше платных сообщений.
 *
 * С октября каждое исходящее сообщение WhatsApp стоит клинике ~8 ₸. Живая
 * переписка показала, где агент тратил их зря: «да» на единственное
 * предложенное время при переносе упиралось в «сначала выберите вариант»;
 * на «17:33» агент отвечал «Посмотреть другой день?», а на «ближайшее к нему»
 * — самые ранние окна дня; на «спасибо» агент отвечал «пожалуйста»; после
 * «подключаю администратора» слал ещё «сообщение получено»; напоминание
 * приходило через час после «Запись подтверждена!».
 */

import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { findSlotProposedInText } from "@/lib/agent/booking-dialog";
import { isCourtesyOnly, processPatientMessage } from "@/lib/agent/process-message";
import { listAvailableSlots, listSlotsNearTime } from "@/lib/booking/slots";
import { dentalRepository } from "@/lib/data/repository";
import { PRIMARY_CLINIC_ID } from "@/lib/data/clinic";
import { findDueAppointmentReminders } from "@/lib/reminders/service";
import type { AvailableSlot } from "@/lib/domain-types";
import { installDemoClinic } from "./fixtures";

const TIME_ZONE = "Asia/Almaty";

beforeEach(() => {
  installDemoClinic();
  delete process.env.OPENAI_API_KEY;
  delete process.env.AI_GATEWAY_API_KEY;
  delete process.env.VERCEL_OIDC_TOKEN;
});

function dateKey(date: Date): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: TIME_ZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(date);
}

function localMinutes(startsAt: string): number {
  const [hour, minute] = new Intl.DateTimeFormat("en-GB", {
    timeZone: TIME_ZONE,
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  })
    .format(new Date(startsAt))
    .split(":")
    .map(Number);
  return hour * 60 + minute;
}

function workday(from: number): string {
  for (let offset = from; offset < from + 10; offset += 1) {
    const key = dateKey(new Date(Date.now() + offset * 86_400_000));
    const weekday = new Date(`${key}T12:00:00Z`).getUTCDay();
    if (weekday >= 1 && weekday <= 5) return key;
  }
  throw new Error("Не нашёлся рабочий день");
}

function sender(conversationId: string, phone: string) {
  return (message: string) =>
    processPatientMessage({
      clinicId: PRIMARY_CLINIC_ID,
      conversationId,
      patientName: "Пациент",
      patientPhone: phone,
      message,
    });
}

test("в ответе о переносе текущая запись не мешает понять предложенное время", () => {
  const offered: AvailableSlot[] = [
    { startsAt: "2030-09-05T13:00:00.000Z", endsAt: "2030-09-05T13:30:00.000Z", label: "чт, 5 сент., 18:00" },
  ];
  const text = "🔄 Ваша текущая запись: 5 сентября в 17:00. Свободно новое время: • 18:00. Переносим?";
  assert.equal(findSlotProposedInText(text, offered, TIME_ZONE)?.startsAt, offered[0].startsAt);
});

test("«да» на единственное предложенное время переносит запись без лишнего шага", async () => {
  const phone = "77004440011";
  const conversationId = `wa_${phone}`;
  const day = workday(3);
  const [first, second] = await listAvailableSlots(PRIMARY_CLINIC_ID, 30, 2, day, {
    serviceId: "service_consultation",
    dateOnly: true,
  });
  await dentalRepository.ensureConversation(PRIMARY_CLINIC_ID, conversationId, "Пациент", phone);
  const appointment = await dentalRepository.createAppointment(PRIMARY_CLINIC_ID, {
    patientName: "Пациент",
    patientPhone: phone,
    serviceId: "service_consultation",
    startsAt: first.startsAt,
    endsAt: first.endsAt,
    source: "whatsapp",
  });
  // Так черновик и реплика выглядят после ответа модели на «перенесите на …».
  await dentalRepository.setBookingDraft(PRIMARY_CLINIC_ID, conversationId, {
    serviceId: "service_consultation",
    offeredSlots: [second],
    selectedStartsAt: null,
    rescheduleAppointmentId: appointment.id,
  });
  const clock = (iso: string) =>
    `${String(Math.floor(localMinutes(iso) / 60)).padStart(2, "0")}:${String(localMinutes(iso) % 60).padStart(2, "0")}`;
  await dentalRepository.addMessage(PRIMARY_CLINIC_ID, conversationId, {
    role: "agent",
    body: `🔄 Ваша текущая запись: в ${clock(first.startsAt)}. Свободно новое время: • ${clock(second.startsAt)}`,
  });

  const reply = await sender(conversationId, phone)("Да");
  assert.match(reply.text, /Запись перенесена/);
  const moved = (await dentalRepository.listAppointments(PRIMARY_CLINIC_ID)).find(
    (item) => item.id === appointment.id,
  );
  assert.equal(moved?.startsAt, second.startsAt);
});

test("ближайшее к названному времени, а не самое раннее окно дня", async () => {
  const day = workday(2);
  const all = await listAvailableSlots(PRIMARY_CLINIC_ID, 30, 500, day, {
    serviceId: "service_consultation",
    dateOnly: true,
  });
  const target = 17 * 60 + 33;
  const closest = all.toSorted(
    (left, right) => Math.abs(localMinutes(left.startsAt) - target) - Math.abs(localMinutes(right.startsAt) - target),
  )[0];

  const near = await listSlotsNearTime(PRIMARY_CLINIC_ID, 30, 3, day, target, {
    serviceId: "service_consultation",
    dateOnly: true,
  });
  assert.equal(near.length, 3);
  assert.ok(near.some((slot) => slot.startsAt === closest.startsAt), "самое близкое окно в списке");
  assert.ok(near.every((slot) => localMinutes(slot.startsAt) >= 12 * 60), "утро не предлагается");
});

test("«на 17:33» сразу получает ближайшие окна вместо «посмотреть другой день?»", async () => {
  const send = sender("wa_77004440022", "77004440022");
  const offer = await send("Можно записаться на консультацию?");
  assert.ok(offer.slots?.length);

  const reply = await send("а на 17:33?");
  assert.match(reply.text, /Ближайшее время/);
  assert.doesNotMatch(reply.text, /другой день/);
  // Ловим прежнюю ошибку: самые ранние окна дня вместо ближайших к 17:33.
  // Сравнивать с самым ранним окном первого предложения нельзя: к полудню на
  // сегодня остаётся пять окон, и все пять — честно ближайшие, включая самое
  // раннее. Поэтому проверка другая: среди свободных окон того же дня нет
  // непредложенного, которое ближе к 17:33, чем самое дальнее из предложенных.
  const target = 17 * 60 + 33;
  const offeredDistance = (slot: AvailableSlot) => Math.abs(localMinutes(slot.startsAt) - target);
  assert.ok(reply.slots?.length);
  const day = dateKey(new Date(reply.slots[0].startsAt));
  const offeredThatDay = reply.slots.filter((slot) => dateKey(new Date(slot.startsAt)) === day);
  const farthestOffered = Math.max(...offeredThatDay.map(offeredDistance));
  const sameDay = await listAvailableSlots(PRIMARY_CLINIC_ID, 30, 500, day, {
    serviceId: "service_consultation",
    dateOnly: true,
  });
  const skippedCloser = sameDay.filter(
    (slot) =>
      !offeredThatDay.some((offered) => offered.startsAt === slot.startsAt) &&
      offeredDistance(slot) < farthestOffered,
  );
  assert.deepEqual(skippedCloser, [], "не самое раннее окно дня, а ближайшие к 17:33");
  assert.ok(
    Math.min(...reply.slots.map(offeredDistance)) <= Math.min(...(offer.slots ?? []).map(offeredDistance)),
    "ближайшее к 17:33 окно не дальше, чем в первом предложении",
  );
});

test("на благодарность после завершённого разговора агент молчит", async () => {
  const conversationId = "wa_77004440033";
  const send = sender(conversationId, "77004440033");
  await send("Можно записаться на консультацию?");
  await send("1");
  const booked = await send("да");
  assert.match(booked.text, /Запись подтверждена/);
  const intent = (await dentalRepository.getConversation(PRIMARY_CLINIC_ID, conversationId))?.intent;

  const thanks = await send("Спасибо большое!");
  assert.equal(thanks.silent, true);
  const conversation = await dentalRepository.getConversation(PRIMARY_CLINIC_ID, conversationId);
  assert.equal(conversation?.status, "agent_active", "молчание — не передача человеку");
  assert.equal(conversation?.intent, intent, "в карточке остаётся тема разговора");
  assert.equal(conversation?.messages.at(-1)?.role, "patient", "ответ агента не сохранён и не отправлен");
});

test("согласие и вопрос с благодарностью — не повод молчать", () => {
  const question = "Хотите подобрать свободное время?";
  const statement = "✅ Запись подтверждена! Если планы изменятся, напишите сюда.";

  assert.equal(isCourtesyOnly("спасибо", statement), true);
  assert.equal(isCourtesyOnly("Рахмет!", statement), true);
  assert.equal(isCourtesyOnly("ок, спасибо", statement), true);
  assert.equal(isCourtesyOnly("👍", statement), true);

  assert.equal(isCourtesyOnly("хорошо, спасибо", question), false, "«хорошо» на вопрос — согласие");
  assert.equal(isCourtesyOnly("👍", question), false);
  assert.equal(isCourtesyOnly("Спасибо, а сколько стоит чистка?", statement), false);
  assert.equal(isCourtesyOnly("хорошо", statement), false, "без благодарности — не вежливость");
  assert.equal(isCourtesyOnly("Здравствуйте", statement), false);
});

test("записавшемуся в чате незадолго до приёма напоминание не шлётся", async () => {
  const startsAt = new Date(Date.now() + 60 * 60_000);
  const endsAt = new Date(startsAt.getTime() + 30 * 60_000);
  const inChat = await dentalRepository.createAppointment(PRIMARY_CLINIC_ID, {
    patientName: "Пациент чата",
    patientPhone: "77004440044",
    serviceId: "service_consultation",
    startsAt: startsAt.toISOString(),
    endsAt: endsAt.toISOString(),
    staffId: null,
    source: "whatsapp",
  });
  const byPhone = await dentalRepository.createAppointment(PRIMARY_CLINIC_ID, {
    patientName: "Пациент по телефону",
    patientPhone: "77004440055",
    serviceId: "service_therapy",
    startsAt: new Date(startsAt.getTime() + 60 * 60_000).toISOString(),
    endsAt: new Date(startsAt.getTime() + 120 * 60_000).toISOString(),
    staffId: null,
    source: "admin",
  });
  await dentalRepository.updateAgentSettings(PRIMARY_CLINIC_ID, {
    remindersEnabled: true,
    reminderLeadHours: 2,
  });

  const due = (await findDueAppointmentReminders(PRIMARY_CLINIC_ID, new Date(Date.now() + 30 * 60_000))).map(
    (item) => item.id,
  );
  assert.ok(!due.includes(inChat.id), "подтверждение только что пришло в чат");
  assert.ok(due.includes(byPhone.id), "записанному администратором напоминание нужно");
});
