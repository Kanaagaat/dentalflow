import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { listAvailableSlots } from "@/lib/booking/slots";
import { dentalRepository } from "@/lib/data/repository";
import { DEMO_CLINIC_ID } from "@/lib/data/seed";
import {
  findDueAppointmentReminders,
  sendDueAppointmentReminders,
} from "@/lib/reminders/service";

beforeEach(() => {
  globalThis.dentalFlowStore = undefined;
});

test("двухнедельный отпуск исключает весь диапазон из свободных слотов", () => {
  const initial = listAvailableSlots(DEMO_CLINIC_ID, 30, 5);
  assert.ok(initial.length > 0);
  const startDate = initial[0].startsAt.slice(0, 10);
  const end = new Date(`${startDate}T12:00:00Z`);
  end.setUTCDate(end.getUTCDate() + 13);
  const endDate = end.toISOString().slice(0, 10);

  dentalRepository.addAvailabilityException(DEMO_CLINIC_ID, {
    type: "vacation",
    startDate,
    endDate,
    reason: "Отпуск врача",
  });

  const afterVacation = listAvailableSlots(DEMO_CLINIC_ID, 30, 5, startDate);
  assert.ok(afterVacation.length > 0);
  assert.equal(
    afterVacation.some((slot) => {
      const date = slot.startsAt.slice(0, 10);
      return date >= startDate && date <= endDate;
    }),
    false,
  );
});

test("дополнительные часы открывают слот даже в обычный выходной", () => {
  const date = new Date();
  date.setUTCHours(12, 0, 0, 0);
  const daysUntilSunday = (7 - date.getUTCDay()) % 7 || 7;
  date.setUTCDate(date.getUTCDate() + daysUntilSunday);
  const sunday = date.toISOString().slice(0, 10);
  dentalRepository.addAvailabilityException(DEMO_CLINIC_ID, {
    type: "extra_hours",
    startDate: sunday,
    endDate: sunday,
    startTime: "20:00",
    endTime: "21:00",
    reason: "Дополнительный приём",
  });

  const slots = listAvailableSlots(DEMO_CLINIC_ID, 60, 20, sunday);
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

test("напоминание попадает в очередь за выбранные два часа и не дублируется", () => {
  const now = new Date("2030-06-03T08:00:00.000Z");
  dentalRepository.updateAgentSettings(DEMO_CLINIC_ID, {
    remindersEnabled: true,
    reminderLeadHours: 2,
  });
  const appointment = dentalRepository.createAppointment(DEMO_CLINIC_ID, {
    patientName: "Тестовый пациент",
    patientPhone: "+77001234567",
    serviceId: "service_consultation",
    startsAt: "2030-06-03T09:30:00.000Z",
    endsAt: "2030-06-03T10:00:00.000Z",
    source: "admin",
  });

  assert.equal(
    findDueAppointmentReminders(DEMO_CLINIC_ID, now).some((item) => item.id === appointment.id),
    true,
  );
  dentalRepository.markReminderSent(DEMO_CLINIC_ID, appointment.id, now.toISOString());
  assert.equal(
    findDueAppointmentReminders(DEMO_CLINIC_ID, now).some((item) => item.id === appointment.id),
    false,
  );
});

test("выключенные напоминания не создают очередь", () => {
  dentalRepository.updateAgentSettings(DEMO_CLINIC_ID, { remindersEnabled: false });
  assert.deepEqual(findDueAppointmentReminders(DEMO_CLINIC_ID), []);
});

test("неуспешная отправка WhatsApp не помечает напоминание доставленным", async () => {
  const now = new Date("2030-06-03T08:00:00.000Z");
  delete process.env.WHATSAPP_ACCESS_TOKEN;
  const appointment = dentalRepository.createAppointment(DEMO_CLINIC_ID, {
    patientName: "Тестовый пациент",
    patientPhone: "+77001234567",
    serviceId: "service_consultation",
    startsAt: "2030-06-03T09:00:00.000Z",
    endsAt: "2030-06-03T09:30:00.000Z",
    source: "admin",
  });

  const results = await sendDueAppointmentReminders(DEMO_CLINIC_ID, now);
  assert.equal(results.find((item) => item.appointmentId === appointment.id)?.sent, false);
  assert.equal(
    dentalRepository.listAppointments(DEMO_CLINIC_ID).find((item) => item.id === appointment.id)
      ?.reminderSentAt,
    null,
  );
});
