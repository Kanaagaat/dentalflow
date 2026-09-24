import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import { reschedulePatientAppointment } from "@/lib/booking/appointment-changes";
import { listAvailableSlots } from "@/lib/booking/slots";
import { PRIMARY_CLINIC_ID } from "@/lib/data/clinic";
import { dentalRepository } from "@/lib/data/repository";
import type { Appointment } from "@/lib/domain-types";
import {
  REMINDER_MAX_DELIVERIES,
  REMINDER_TOPIC,
  ReminderSweepBusyError,
  processReminderWakeup,
  reminderRetry,
  scheduleAppointmentReminder,
  setReminderQueueSender,
  type ReminderWakeup,
} from "@/lib/reminders/queue";
import { PUT as reminderSettingsRoute } from "@/app/api/dashboard/reminder-settings/route";
import { POST as createAppointmentRoute } from "@/app/api/dashboard/appointments/route";
import { installDemoClinic, signedInCookie } from "./fixtures";

interface Sent {
  topic: string;
  payload: ReminderWakeup;
  options: { delaySeconds: number; retentionSeconds: number; idempotencyKey: string };
}

let sent: Sent[] = [];
const ORIGINAL_ENV = {
  phoneNumberId: process.env.WHATSAPP_PHONE_NUMBER_ID,
  token: process.env.WHATSAPP_ACCESS_TOKEN,
  queue: process.env.REMINDER_QUEUE,
};
const originalFetch = globalThis.fetch;

beforeEach(async () => {
  installDemoClinic();
  sent = [];
  setReminderQueueSender(async (topic, payload, options) => {
    sent.push({ topic, payload, options });
  });
  delete process.env.REMINDER_QUEUE;
  await dentalRepository.updateAgentSettings(PRIMARY_CLINIC_ID, {
    remindersEnabled: true,
    reminderLeadHours: 2,
  });
});

afterEach(() => {
  setReminderQueueSender(null);
  globalThis.fetch = originalFetch;
  for (const [key, value] of [
    ["WHATSAPP_PHONE_NUMBER_ID", ORIGINAL_ENV.phoneNumberId],
    ["WHATSAPP_ACCESS_TOKEN", ORIGINAL_ENV.token],
    ["REMINDER_QUEUE", ORIGINAL_ENV.queue],
  ] as const) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
});

async function book(startsAt: string, source: Appointment["source"] = "admin") {
  return dentalRepository.createAppointment(PRIMARY_CLINIC_ID, {
    patientName: "Тестовый пациент",
    patientPhone: "77001234567",
    serviceId: "service_consultation",
    startsAt,
    endsAt: new Date(Date.parse(startsAt) + 30 * 60_000).toISOString(),
    source,
  });
}

/** WhatsApp принимает всё; возвращает список отправленных типов сообщений. */
function acceptWhatsApp(): string[] {
  process.env.WHATSAPP_PHONE_NUMBER_ID = "test-phone-number-id";
  process.env.WHATSAPP_ACCESS_TOKEN = "test-token";
  const types: string[] = [];
  globalThis.fetch = (async (_url: string, init?: { body?: string }) => {
    types.push(JSON.parse(String(init?.body ?? "{}")).type);
    return new Response(JSON.stringify({ messages: [{ id: `wamid.${types.length}` }] }), {
      status: 200,
    });
  }) as typeof globalThis.fetch;
  return types;
}

const NOW = new Date("2030-06-03T06:00:00.000Z");

test("будильник звонит в момент «за N часов» с небольшим запасом", async () => {
  const appointment = await book("2030-06-03T11:00:00.000Z");
  assert.equal(await scheduleAppointmentReminder(PRIMARY_CLINIC_ID, appointment, NOW), true);

  assert.equal(sent.length, 1);
  const [wakeup] = sent;
  assert.equal(wakeup.topic, REMINDER_TOPIC);
  assert.deepEqual(wakeup.payload, { clinicId: PRIMARY_CLINIC_ID, appointmentId: appointment.id });
  // 11:00 − 2 часа = 09:00, от 06:00 это 3 часа и 15 секунд запаса.
  assert.equal(wakeup.options.delaySeconds, 3 * 3600 + 15);
  assert.equal(wakeup.options.retentionSeconds, 3 * 3600 + 15 + 86_400);
  assert.equal(
    wakeup.options.idempotencyKey,
    `${PRIMARY_CLINIC_ID}:${appointment.id}:2030-06-03T09:00:00.000Z`,
  );
});

test("срок уже наступил — будильник звонит сразу", async () => {
  const appointment = await book("2030-06-03T07:00:00.000Z");
  await scheduleAppointmentReminder(PRIMARY_CLINIC_ID, appointment, NOW);
  assert.equal(sent[0]?.options.delaySeconds, 15);
});

test("будильник не ставится, когда напоминать нечего", async () => {
  const cancelled = await book("2030-06-03T11:00:00.000Z");
  await dentalRepository.updateAppointment(PRIMARY_CLINIC_ID, cancelled.id, { status: "cancelled" });
  const reminded = await book("2030-06-03T12:00:00.000Z");
  await dentalRepository.markReminderSent(PRIMARY_CLINIC_ID, reminded.id, NOW.toISOString());
  const past = await book("2030-06-03T05:00:00.000Z");
  const farAway = await book("2030-06-12T11:00:00.000Z");

  for (const appointment of await dentalRepository.listAppointments(PRIMARY_CLINIC_ID)) {
    if (![cancelled.id, reminded.id, past.id, farAway.id].includes(appointment.id)) continue;
    assert.equal(
      await scheduleAppointmentReminder(PRIMARY_CLINIC_ID, appointment, NOW),
      false,
      appointment.startsAt,
    );
  }
  assert.equal(sent.length, 0);
});

test("свежая запись из чата будильника не получает — подтверждение уже в чате", async () => {
  const now = new Date();
  const appointment = await book(new Date(now.getTime() + 5 * 3600_000).toISOString(), "whatsapp");
  assert.equal(await scheduleAppointmentReminder(PRIMARY_CLINIC_ID, appointment, now), false);
});

test("выключенные напоминания и аварийный выключатель будильников не ставят", async () => {
  const appointment = await book("2030-06-03T11:00:00.000Z");
  await dentalRepository.updateAgentSettings(PRIMARY_CLINIC_ID, { remindersEnabled: false });
  assert.equal(await scheduleAppointmentReminder(PRIMARY_CLINIC_ID, appointment, NOW), false);

  await dentalRepository.updateAgentSettings(PRIMARY_CLINIC_ID, { remindersEnabled: true });
  process.env.REMINDER_QUEUE = "off";
  assert.equal(await scheduleAppointmentReminder(PRIMARY_CLINIC_ID, appointment, NOW), false);
  assert.equal(sent.length, 0);
});

test("сбой очереди не отменяет запись", async () => {
  setReminderQueueSender(async () => {
    throw new Error("очередь недоступна");
  });
  const appointment = await book("2030-06-03T11:00:00.000Z");
  assert.equal(await scheduleAppointmentReminder(PRIMARY_CLINIC_ID, appointment, NOW), false);
});

test("будильник в срок отправляет напоминание, повторный звонок — ничего", async () => {
  const types = acceptWhatsApp();
  const appointment = await book("2030-06-03T11:00:00.000Z");
  const dueNow = new Date("2030-06-03T09:00:15.000Z");
  const payload = { clinicId: PRIMARY_CLINIC_ID, appointmentId: appointment.id };

  await processReminderWakeup(payload, { messageId: "m-1" }, dueNow);
  assert.deepEqual(types, ["template"]);
  const stored = (await dentalRepository.listAppointments(PRIMARY_CLINIC_ID)).find(
    (item) => item.id === appointment.id,
  );
  assert.notEqual(stored?.reminderSentAt, null);

  // Очередь доставляет «хотя бы один раз»: второй звонок пациенту не пишет.
  await processReminderWakeup(payload, { messageId: "m-1" }, dueNow);
  assert.deepEqual(types, ["template"]);
});

test("упреждение уменьшили — будильник переставляет себя к новому сроку", async () => {
  const types = acceptWhatsApp();
  const appointment = await book("2030-06-03T11:00:00.000Z");
  await dentalRepository.updateAgentSettings(PRIMARY_CLINIC_ID, { reminderLeadHours: 1 });

  await processReminderWakeup(
    { clinicId: PRIMARY_CLINIC_ID, appointmentId: appointment.id },
    { messageId: "m-2" },
    new Date("2030-06-03T09:00:15.000Z"),
  );
  assert.deepEqual(types, [], "за два часа при упреждении в час — рано");
  assert.equal(sent.length, 1);
  // Новый срок 10:00: осталось 59 минут 45 секунд и 15 секунд запаса.
  assert.equal(sent[0].options.delaySeconds, 3600);
  assert.match(sent[0].options.idempotencyKey, /2030-06-03T10:00:00\.000Z$/);
});

test("отменённую запись будильник не трогает", async () => {
  const types = acceptWhatsApp();
  const appointment = await book("2030-06-03T11:00:00.000Z");
  await dentalRepository.updateAppointment(PRIMARY_CLINIC_ID, appointment.id, { status: "cancelled" });

  await processReminderWakeup(
    { clinicId: PRIMARY_CLINIC_ID, appointmentId: appointment.id },
    { messageId: "m-3" },
    new Date("2030-06-03T09:00:15.000Z"),
  );
  assert.deepEqual(types, []);
  assert.equal(sent.length, 0);
});

test("испорченный будильник подтверждается, а не повторяется", async () => {
  await processReminderWakeup({ broken: true }, { messageId: "m-4" }, NOW);
  assert.equal(sent.length, 0);
});

test("перенос ставит будильник к новому времени", async () => {
  const [first, second] = await listAvailableSlots(PRIMARY_CLINIC_ID, 30, 2);
  assert.ok(first && second);
  const appointment = await book(first.startsAt);

  const result = await reschedulePatientAppointment({
    clinicId: PRIMARY_CLINIC_ID,
    patientPhone: "77001234567",
    appointmentId: appointment.id,
    startsAt: second.startsAt,
  });
  assert.equal(result.ok, true);
  const dueAt = new Date(Date.parse(second.startsAt) - 2 * 3600_000).toISOString();
  assert.equal(
    sent.some((item) => item.options.idempotencyKey.endsWith(`${appointment.id}:${dueAt}`)),
    true,
  );
});

test("запись из админки ставит будильник", async () => {
  const [slot] = await listAvailableSlots(PRIMARY_CLINIC_ID, 30, 1);
  assert.ok(slot);
  // Форма админки принимает местные дату и время клиники (Asia/Almaty).
  const local = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Almaty",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(new Date(slot.startsAt));
  const [date, time] = local.split(", ");

  const response = await createAppointmentRoute(
    new Request("https://example.test/api/dashboard/appointments", {
      method: "POST",
      headers: { "content-type": "application/json", cookie: await signedInCookie() },
      body: JSON.stringify({
        patientName: "Асель Досжанова",
        patientPhone: "+7 700 111 22 33",
        serviceId: "service_consultation",
        date,
        time,
      }),
    }),
  );
  assert.equal(response.status, 201);
  const created = (await response.json()) as { id: string };
  assert.deepEqual(sent.map((item) => item.payload.appointmentId), [created.id]);
});

test("смена настроек дозаписывает будильники ближайших записей", async () => {
  const now = Date.now();
  const soon = await book(new Date(now + 26 * 3600_000).toISOString());
  const later = await book(new Date(now + 10 * 24 * 3600_000).toISOString());

  const response = await reminderSettingsRoute(
    new Request("http://localhost/api/dashboard/reminder-settings", {
      method: "PUT",
      headers: { "content-type": "application/json", cookie: await signedInCookie() },
      body: JSON.stringify({ enabled: true, leadHours: 1 }),
    }),
  );
  assert.equal(response.status, 200);
  const ids = sent.map((item) => item.payload.appointmentId);
  assert.equal(ids.includes(soon.id), true, "запись через сутки — в окне очереди");
  assert.equal(ids.includes(later.id), false, "запись через 10 дней подберёт дозапись позже");
});

test("повторы: занятый замок — через 20 секунд, после последней попытки — стоп", () => {
  assert.deepEqual(reminderRetry(new ReminderSweepBusyError(), { deliveryCount: 1 }), {
    afterSeconds: 20,
  });
  assert.deepEqual(reminderRetry(new Error(), { deliveryCount: 1 }), { afterSeconds: 30 });
  assert.deepEqual(reminderRetry(new Error(), { deliveryCount: REMINDER_MAX_DELIVERIES }), {
    acknowledge: true,
  });
});

test("vercel.json регистрирует потребителя будильников с тем же топиком и числом попыток", () => {
  const config = JSON.parse(readFileSync(resolve("vercel.json"), "utf8")) as {
    functions: Record<
      string,
      { experimentalTriggers?: { type: string; topic: string; maxDeliveries?: number }[] }
    >;
  };
  const trigger = config.functions["src/app/api/queues/appointment-reminders/route.ts"]
    ?.experimentalTriggers?.[0];
  assert.equal(trigger?.type, "queue/v2beta");
  assert.equal(trigger?.topic, REMINDER_TOPIC);
  assert.equal(trigger?.maxDeliveries, REMINDER_MAX_DELIVERIES);
});
