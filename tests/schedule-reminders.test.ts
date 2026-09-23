import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { listAvailableSlots } from "@/lib/booking/slots";
import { dentalRepository } from "@/lib/data/repository";
import { phoneKey } from "@/lib/data/phone";
import { PRIMARY_CLINIC_ID } from "@/lib/data/clinic";
import { installDemoClinic } from "./fixtures";
import {
  findDueAppointmentReminders,
  runReminderSweep,
  sendDueAppointmentReminders,
} from "@/lib/reminders/service";

beforeEach(() => {
  installDemoClinic();
});

test("двухнедельный отпуск исключает весь диапазон из свободных слотов", async () => {
  const initial = await listAvailableSlots(PRIMARY_CLINIC_ID, 30, 5);
  assert.ok(initial.length > 0);
  const startDate = initial[0].startsAt.slice(0, 10);
  const end = new Date(`${startDate}T12:00:00Z`);
  end.setUTCDate(end.getUTCDate() + 13);
  const endDate = end.toISOString().slice(0, 10);

  await dentalRepository.addAvailabilityException(PRIMARY_CLINIC_ID, {
    type: "vacation",
    startDate,
    endDate,
    reason: "Отпуск врача",
  });

  const afterVacation = await listAvailableSlots(PRIMARY_CLINIC_ID, 30, 5, startDate);
  assert.ok(afterVacation.length > 0);
  assert.equal(
    afterVacation.some((slot) => {
      const date = slot.startsAt.slice(0, 10);
      return date >= startDate && date <= endDate;
    }),
    false,
  );
});

test("дополнительные часы открывают слот даже в обычный выходной", async () => {
  const date = new Date();
  date.setUTCHours(12, 0, 0, 0);
  const daysUntilSunday = (7 - date.getUTCDay()) % 7 || 7;
  date.setUTCDate(date.getUTCDate() + daysUntilSunday);
  const sunday = date.toISOString().slice(0, 10);
  await dentalRepository.addAvailabilityException(PRIMARY_CLINIC_ID, {
    type: "extra_hours",
    startDate: sunday,
    endDate: sunday,
    startTime: "20:00",
    endTime: "21:00",
    reason: "Дополнительный приём",
  });

  const slots = await listAvailableSlots(PRIMARY_CLINIC_ID, 60, 20, sunday);
  const localParts = (iso: string) =>
    new Intl.DateTimeFormat("en-CA", {
      timeZone: "Asia/Almaty",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    }).format(new Date(iso));
  assert.equal(
    slots.some((slot) => localParts(slot.startsAt).includes(`${sunday}, 20:00`)),
    true,
  );
});

test("поиск вечернего времени не обрезается первыми пятью утренними слотами", async () => {
  const initial = await listAvailableSlots(PRIMARY_CLINIC_ID, 30, 1);
  assert.ok(initial[0]);
  const date = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Almaty",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date(initial[0].startsAt));
  const weekday = new Date(`${date}T12:00:00Z`).getUTCDay();
  const rule = (await dentalRepository.listAvailability(PRIMARY_CLINIC_ID)).find(
    (item) => item.dayOfWeek === weekday,
  );
  assert.ok(rule);
  await dentalRepository.updateAvailability(PRIMARY_CLINIC_ID, rule.id, {
    endTime: "23:00",
  });

  const evening = await listAvailableSlots(PRIMARY_CLINIC_ID, 30, 5, date, {
    serviceId: "service_consultation",
    minStartMinute: 18 * 60,
    maxStartMinute: 23 * 60 + 59,
    dateOnly: true,
  });

  assert.ok(evening.length > 0);
  assert.equal(
    evening.every((slot) => {
      const hour = Number(new Intl.DateTimeFormat("en-GB", {
        timeZone: "Asia/Almaty",
        hour: "2-digit",
        hourCycle: "h23",
      }).format(new Date(slot.startsAt)));
      return hour >= 18;
    }),
    true,
  );
});

test("напоминание попадает в очередь за выбранные два часа и не дублируется", async () => {
  const now = new Date("2030-06-03T08:00:00.000Z");
  await dentalRepository.updateAgentSettings(PRIMARY_CLINIC_ID, {
    remindersEnabled: true,
    reminderLeadHours: 2,
  });
  const appointment = await dentalRepository.createAppointment(PRIMARY_CLINIC_ID, {
    patientName: "Тестовый пациент",
    patientPhone: "+77001234567",
    serviceId: "service_consultation",
    startsAt: "2030-06-03T09:30:00.000Z",
    endsAt: "2030-06-03T10:00:00.000Z",
    source: "admin",
  });

  assert.equal(
    (await findDueAppointmentReminders(PRIMARY_CLINIC_ID, now)).some((item) => item.id === appointment.id),
    true,
  );
  await dentalRepository.markReminderSent(PRIMARY_CLINIC_ID, appointment.id, now.toISOString());
  assert.equal(
    (await findDueAppointmentReminders(PRIMARY_CLINIC_ID, now)).some((item) => item.id === appointment.id),
    false,
  );
});

test("выключенные напоминания не создают очередь", async () => {
  await dentalRepository.updateAgentSettings(PRIMARY_CLINIC_ID, { remindersEnabled: false });
  assert.deepEqual(await findDueAppointmentReminders(PRIMARY_CLINIC_ID), []);
});

test("неуспешная отправка WhatsApp не помечает напоминание доставленным", async () => {
  const now = new Date("2030-06-03T08:00:00.000Z");
  delete process.env.WHATSAPP_ACCESS_TOKEN;
  // Номер у клиники есть, токена нет: проверяем именно отказ Meta, а не отказ
  // «слать нечем» — у него отдельный тест ниже.
  process.env.WHATSAPP_PHONE_NUMBER_ID = "test-phone-number-id";
  const appointment = await dentalRepository.createAppointment(PRIMARY_CLINIC_ID, {
    patientName: "Тестовый пациент",
    patientPhone: "+77001234567",
    serviceId: "service_consultation",
    startsAt: "2030-06-03T09:00:00.000Z",
    endsAt: "2030-06-03T09:30:00.000Z",
    source: "admin",
  });

  const results = await sendDueAppointmentReminders(PRIMARY_CLINIC_ID, now);
  assert.equal(results.find((item) => item.appointmentId === appointment.id)?.sent, false);
  assert.equal(
    (await dentalRepository.listAppointments(PRIMARY_CLINIC_ID)).find((item) => item.id === appointment.id)
      ?.reminderSentAt,
    null,
  );
});

test("клиника без подключённого номера напоминаний не шлёт", async () => {
  // Иначе рассылка второй клиники, у которой номер ещё не заведён, уходила бы с
  // номера первой: пациент получал бы напоминание от чужой стоматологии.
  delete process.env.WHATSAPP_PHONE_NUMBER_ID;
  const now = new Date("2030-06-03T08:00:00.000Z");
  await dentalRepository.createAppointment(PRIMARY_CLINIC_ID, {
    patientName: "Тестовый пациент",
    patientPhone: "+77001234567",
    serviceId: "service_consultation",
    startsAt: "2030-06-03T09:00:00.000Z",
    endsAt: "2030-06-03T09:30:00.000Z",
    source: "admin",
  });

  assert.deepEqual(await sendDueAppointmentReminders(PRIMARY_CLINIC_ID, now), []);
});

test("до наступления выбранного часа очередь пуста, ровно в него — нет", async () => {
  // Тот самый случай, из-за которого напоминания не приходили: очередь пуста
  // ровно до момента «за N часов», и наполняется только тогда. Планировщик,
  // который заглядывает раз в сутки, этот момент почти всегда проходит мимо —
  // отсюда требование к внешнему тику раз в 20 минут.
  await dentalRepository.updateAgentSettings(PRIMARY_CLINIC_ID, {
    remindersEnabled: true,
    reminderLeadHours: 2,
  });
  const appointment = await dentalRepository.createAppointment(PRIMARY_CLINIC_ID, {
    patientName: "Тестовый пациент",
    patientPhone: "+77001234567",
    serviceId: "service_consultation",
    startsAt: "2030-06-03T09:00:00.000Z",
    endsAt: "2030-06-03T09:30:00.000Z",
    source: "admin",
  });
  const due = async (iso: string) =>
    (await findDueAppointmentReminders(PRIMARY_CLINIC_ID, new Date(iso))).some(
      (item) => item.id === appointment.id,
    );

  assert.equal(await due("2030-06-03T06:59:00.000Z"), false, "за 2 часа 1 минуту — рано");
  assert.equal(await due("2030-06-03T07:00:00.000Z"), true, "ровно за 2 часа — пора");
  assert.equal(await due("2030-06-03T08:40:00.000Z"), true, "опоздавший тик всё ещё шлёт");
  assert.equal(await due("2030-06-03T09:00:00.000Z"), false, "приём начался — поздно");
});

test("проход планировщика без базы выполняется, а не молчит", async () => {
  // Локально и в тестах базы нет, конкурентных инстансов тоже — замок не нужен
  // и не должен превращать проход в «пропущено».
  const sweep = await runReminderSweep(new Date("2030-06-03T07:00:00.000Z"));
  assert.equal(sweep.ran, true);
});

test("отклонённый шаблон не отменяет напоминание, если пациент писал за сутки", async () => {
  // Ровно случай, из-за которого напоминания молчали: шаблона в Meta нет,
  // каждая отправка падает с 132001. Пациент при этом писал в WhatsApp за
  // последние сутки, окно обслуживания открыто — текст дойдёт обычным
  // сообщением. Запись завёл администратор: записавшемуся через агента
  // незадолго до приёма напоминание не шлётся — подтверждение уже в чате.
  const now = new Date();
  process.env.WHATSAPP_PHONE_NUMBER_ID = "test-phone-number-id";
  process.env.WHATSAPP_ACCESS_TOKEN = "test-token";

  const phone = "+77001234567";
  await dentalRepository.ensureConversation(
    PRIMARY_CLINIC_ID,
    `wa_${phoneKey(phone)}`,
    "Тестовый пациент",
    phone,
  );
  await dentalRepository.addMessage(PRIMARY_CLINIC_ID, `wa_${phoneKey(phone)}`, {
    role: "patient",
    body: "Хочу записаться",
  });

  const starts = new Date(now.getTime() + 60 * 60_000);
  const appointment = await dentalRepository.createAppointment(PRIMARY_CLINIC_ID, {
    patientName: "Тестовый пациент",
    patientPhone: phone,
    serviceId: "service_consultation",
    startsAt: starts.toISOString(),
    endsAt: new Date(starts.getTime() + 30 * 60_000).toISOString(),
    source: "admin",
  });

  const calls: Array<{ type: string; body: string }> = [];
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async (_url: string, init?: { body?: string }) => {
    const payload = JSON.parse(String(init?.body ?? "{}"));
    calls.push({ type: payload.type, body: init?.body ?? "" });
    if (payload.type === "template") {
      return new Response(
        JSON.stringify({ error: { code: 132001, message: "template not found" } }),
        { status: 404 },
      );
    }
    return new Response(JSON.stringify({ messages: [{ id: "wamid.test" }] }), { status: 200 });
  }) as typeof globalThis.fetch;

  try {
    const results = await sendDueAppointmentReminders(PRIMARY_CLINIC_ID, now);
    assert.deepEqual(calls.map((call) => call.type), ["template", "text"]);
    assert.equal(results.find((item) => item.appointmentId === appointment.id)?.sent, true);
    assert.match(calls[1].body, /Напоминаем о вашей записи/);
    assert.notEqual(
      (await dentalRepository.listAppointments(PRIMARY_CLINIC_ID)).find(
        (item) => item.id === appointment.id,
      )?.reminderSentAt,
      null,
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("без свежего сообщения пациента запасной путь не включается", async () => {
  // Вне 24 часов свободный текст запрещён правилами WhatsApp: пробовать его
  // означало бы гарантированный отказ 131047 вместо честного «не отправлено».
  const now = new Date();
  process.env.WHATSAPP_PHONE_NUMBER_ID = "test-phone-number-id";
  process.env.WHATSAPP_ACCESS_TOKEN = "test-token";

  const starts = new Date(now.getTime() + 60 * 60_000);
  const appointment = await dentalRepository.createAppointment(PRIMARY_CLINIC_ID, {
    patientName: "Пациент без переписки",
    patientPhone: "+77009998877",
    serviceId: "service_consultation",
    startsAt: starts.toISOString(),
    endsAt: new Date(starts.getTime() + 30 * 60_000).toISOString(),
    source: "admin",
  });

  const types: string[] = [];
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async (_url: string, init?: { body?: string }) => {
    types.push(JSON.parse(String(init?.body ?? "{}")).type);
    return new Response(
      JSON.stringify({ error: { code: 132001, message: "template not found" } }),
      { status: 404 },
    );
  }) as typeof globalThis.fetch;

  try {
    const results = await sendDueAppointmentReminders(PRIMARY_CLINIC_ID, now);
    assert.deepEqual(types, ["template"]);
    assert.equal(results.find((item) => item.appointmentId === appointment.id)?.sent, false);
  } finally {
    globalThis.fetch = originalFetch;
  }
});
