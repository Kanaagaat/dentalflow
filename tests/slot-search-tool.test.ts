/**
 * Поиск свободного времени инструментом модели.
 *
 * Живой прогон с настоящей моделью показал: на фразу без всякого времени она
 * вызывает list_available_slots с `preferredTime: "00:00"`, `timeOfDay:
 * "morning"` и пустыми строками в остальных полях. Инструмент искал приём
 * ровно в полночь, возвращал пустой список, и пациент слышал «свободных окон
 * нет» — при свободном расписании. Самый частый сценарий «болит зуб → запись»
 * срывался через раз.
 */

import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { resolveSlotTimeBounds } from "@/lib/agent/booking-dialog";
import { createDentalAgent } from "@/lib/agent/dental-agent";
import { dentalRepository } from "@/lib/data/repository";
import { PRIMARY_CLINIC_ID } from "@/lib/data/clinic";
import type { AvailableSlot } from "@/lib/domain-types";
import { installDemoClinic } from "./fixtures";

const TIME_ZONE = "Asia/Almaty";
const CONVERSATION_ID = "wa_77005550011";
const PHONE = "77005550011";

beforeEach(() => {
  installDemoClinic();
  delete process.env.OPENAI_API_KEY;
  delete process.env.AI_GATEWAY_API_KEY;
  delete process.env.VERCEL_OIDC_TOKEN;
});

interface SlotToolResult {
  ok: boolean;
  slots?: AvailableSlot[];
  note?: string;
  reason?: string;
}

/** Инструмент агента так, как его вызывает модель, — с последней фразой пациента. */
async function slotTool(latestMessage: string) {
  await dentalRepository.ensureConversation(PRIMARY_CLINIC_ID, CONVERSATION_ID, "Пациент", PHONE);
  const { agent } = await createDentalAgent({
    clinicId: PRIMARY_CLINIC_ID,
    conversationId: CONVERSATION_ID,
    patientName: "Пациент",
    patientPhone: PHONE,
    latestMessage,
    risk: "allow",
  });
  const execute = agent.tools.list_available_slots.execute;
  assert.ok(execute);
  return async (input: Parameters<typeof execute>[0]) =>
    (await execute(input, {
      toolCallId: "test-call",
      messages: [],
    } as unknown as Parameters<typeof execute>[1])) as SlotToolResult;
}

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

/** Ближайший день с нужным днём недели не раньше чем через два дня. */
function upcomingDate(matches: (weekday: number) => boolean): string {
  for (let offset = 2; offset < 14; offset += 1) {
    const key = dateKey(new Date(Date.now() + offset * 86_400_000));
    if (matches(new Date(`${key}T12:00:00Z`).getUTCDay())) return key;
  }
  throw new Error("Не нашёлся подходящий день");
}

const workday = () => upcomingDate((weekday) => weekday >= 1 && weekday <= 5);
// В демо-клинике суббота — выходной.
const saturday = () => upcomingDate((weekday) => weekday === 6);

test("заглушки модели не превращают свободный день в «мест нет»", async () => {
  const day = workday();
  const call = await slotTool("Запишите меня на консультацию");

  // Ровно тот вызов, который модель сделала в живом прогоне.
  const result = await call({
    serviceId: "service_consultation",
    fromDate: day,
    onDate: day,
    preferredTime: "00:00",
    timeOfDay: "morning",
    staffId: "",
    rescheduleAppointmentId: "",
  });

  assert.equal(result.ok, true);
  assert.ok(result.slots?.length, "в рабочий день есть свободное время");
  assert.ok(result.slots.every((slot) => dateKey(new Date(slot.startsAt)) === day));
  assert.equal(result.note, undefined, "ничего не расширялось — пояснение не нужно");

  // Предложенные варианты сохранены: следующее «1» будет к чему привязать.
  const draft = (await dentalRepository.getConversation(PRIMARY_CLINIC_ID, CONVERSATION_ID))
    ?.bookingDraft;
  assert.equal(draft?.offeredSlots.length, result.slots.length);
  assert.equal(draft?.rescheduleAppointmentId, null);
});

test("время из слов пациента важнее значения, которое подставила модель", async () => {
  const day = workday();
  const call = await slotTool("а после обеда можно?");

  const result = await call({
    serviceId: "service_consultation",
    onDate: day,
    preferredTime: "09:00",
  });

  assert.ok(result.slots?.length);
  assert.ok(
    result.slots.every((slot) => localMinutes(slot.startsAt) >= 12 * 60),
    "пациент просил после обеда — утренние 09:00 модели не применяются",
  );
});

test("занятое или нерабочее время расширяется до всего дня с пояснением", async () => {
  const day = workday();
  const call = await slotTool("можно в 20:00?");

  const result = await call({ serviceId: "service_consultation", onDate: day });

  assert.ok(result.slots?.length, "в этот день есть другое время — его и предлагаем");
  assert.ok(result.slots.every((slot) => dateKey(new Date(slot.startsAt)) === day));
  assert.match(result.note ?? "", /запрошенное время/);
});

test("выходной день ведёт к ближайшим рабочим дням, а не к пустому ответу", async () => {
  const day = saturday();
  const call = await slotTool("хочу на консультацию в субботу");

  const result = await call({
    serviceId: "service_consultation",
    onDate: day,
    preferredTime: "00:00",
    timeOfDay: "morning",
  });

  assert.ok(result.slots?.length);
  assert.ok(result.slots.every((slot) => dateKey(new Date(slot.startsAt)) > day));
  assert.match(result.note ?? "", /названный день приёма нет/);
});

test("границы времени: пациент, затем модель, полночь — заглушка", () => {
  assert.deepEqual(resolveSlotTimeBounds("вечером можно?", "09:00"), {
    minStartMinute: 18 * 60,
    maxStartMinute: 23 * 60 + 59,
  });
  assert.deepEqual(resolveSlotTimeBounds("а в пятницу?", "16:30"), {
    minStartMinute: 16 * 60 + 30,
    maxStartMinute: 16 * 60 + 30,
  });
  assert.deepEqual(resolveSlotTimeBounds("а в пятницу?", undefined, "afternoon"), {
    minStartMinute: 12 * 60,
    maxStartMinute: 17 * 60 + 59,
  });
  // «00:00» вместе с timeOfDay — заполненный наугад вызов целиком.
  assert.deepEqual(resolveSlotTimeBounds("хочу на консультацию", "00:00", "morning"), {});
  assert.deepEqual(resolveSlotTimeBounds("хочу на консультацию", "", undefined), {});
});
