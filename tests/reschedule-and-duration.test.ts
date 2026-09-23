/**
 * Перенос записи инструментом модели и длительность приёма у врача.
 *
 * Найдено аудитом:
 * - слов «хочу перенести» хватало, чтобы модель за один ход нашла слоты и
 *   перенесла приём на первый из них — время, которого пациент не видел;
 * - в режиме цен «по врачам» своя длительность приёма врача игнорировалась:
 *   запись на 90-минутный приём уходила в календарь на 30 минут по каталогу,
 *   и следующего пациента ставили внутрь идущего приёма;
 * - запись «ждёт подтверждения» не занимала время.
 */

import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { createDentalAgent } from "@/lib/agent/dental-agent";
import { processPatientMessage } from "@/lib/agent/process-message";
import { checkAppointmentSlot, listAvailableSlots } from "@/lib/booking/slots";
import { dentalRepository } from "@/lib/data/repository";
import { PRIMARY_CLINIC_ID } from "@/lib/data/clinic";
import type { AvailableSlot } from "@/lib/domain-types";
import { demoStaff, installDemoClinic } from "./fixtures";

const TIME_ZONE = "Asia/Almaty";
const PHONE = "77006660011";
const CONVERSATION_ID = `wa_${PHONE}`;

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

/** Рабочий день не раньше чем через `from` дней. */
function workday(from: number): string {
  for (let offset = from; offset < from + 10; offset += 1) {
    const key = dateKey(new Date(Date.now() + offset * 86_400_000));
    const weekday = new Date(`${key}T12:00:00Z`).getUTCDay();
    if (weekday >= 1 && weekday <= 5) return key;
  }
  throw new Error("Не нашёлся рабочий день");
}

async function agentTurn(latestMessage: string) {
  const { agent } = await createDentalAgent({
    clinicId: PRIMARY_CLINIC_ID,
    conversationId: CONVERSATION_ID,
    patientName: "Пациент",
    patientPhone: PHONE,
    latestMessage,
    risk: "allow",
  });
  const call = async <T>(name: keyof typeof agent.tools, input: unknown): Promise<T> => {
    const execute = agent.tools[name].execute as (
      input: unknown,
      options: unknown,
    ) => Promise<T>;
    return execute(input, { toolCallId: "test", messages: [] });
  };
  return call;
}

async function bookedAppointment() {
  await dentalRepository.ensureConversation(PRIMARY_CLINIC_ID, CONVERSATION_ID, "Пациент", PHONE);
  const [slot] = await listAvailableSlots(PRIMARY_CLINIC_ID, 30, 1, workday(4), {
    serviceId: "service_consultation",
  });
  return dentalRepository.createAppointment(PRIMARY_CLINIC_ID, {
    patientName: "Пациент",
    patientPhone: PHONE,
    serviceId: "service_consultation",
    startsAt: slot.startsAt,
    endsAt: slot.endsAt,
    source: "whatsapp",
  });
}

test("перенос в том же ответе, где найдены варианты, запрещён", async () => {
  const appointment = await bookedAppointment();
  const call = await agentTurn("Хочу перенести запись");

  const found = await call<{ slots: AvailableSlot[] }>("list_available_slots", {
    serviceId: "service_consultation",
    onDate: workday(2),
    rescheduleAppointmentId: appointment.id,
  });
  assert.ok(found.slots.length);

  const moved = await call<{ ok: boolean; reason?: string }>("reschedule_appointment", {
    appointmentId: appointment.id,
    startsAt: found.slots[0].startsAt,
  });
  assert.equal(moved.ok, false);
  assert.match(moved.reason ?? "", /покажи пациенту варианты/);

  const unchanged = (await dentalRepository.listAppointments(PRIMARY_CLINIC_ID)).find(
    (item) => item.id === appointment.id,
  );
  assert.equal(unchanged?.startsAt, appointment.startsAt);
});

test("перенос проходит только на тот вариант, который пациент выбрал", async () => {
  const appointment = await bookedAppointment();
  const firstTurn = await agentTurn("Хочу перенести запись");
  const found = await firstTurn<{ slots: AvailableSlot[] }>("list_available_slots", {
    serviceId: "service_consultation",
    onDate: workday(2),
    rescheduleAppointmentId: appointment.id,
  });
  assert.ok(found.slots.length >= 2);

  // Следующим сообщением пациент выбирает второй вариант.
  const secondTurn = await agentTurn("2");
  const wrong = await secondTurn<{ ok: boolean }>("reschedule_appointment", {
    appointmentId: appointment.id,
    startsAt: found.slots[0].startsAt,
  });
  assert.equal(wrong.ok, false, "первый вариант пациент не выбирал");

  const right = await secondTurn<{ ok: boolean }>("reschedule_appointment", {
    appointmentId: appointment.id,
    startsAt: found.slots[1].startsAt,
  });
  assert.equal(right.ok, true);
  const moved = (await dentalRepository.listAppointments(PRIMARY_CLINIC_ID)).find(
    (item) => item.id === appointment.id,
  );
  assert.equal(moved?.startsAt, found.slots[1].startsAt);
});

async function useStaffDuration(minutes: number) {
  await dentalRepository.updateClinic(PRIMARY_CLINIC_ID, { pricingMode: "per_staff" });
  await dentalRepository.upsertStaff(
    PRIMARY_CLINIC_ID,
    demoStaff({
      services: [
        {
          serviceId: "service_consultation",
          priceType: null,
          priceFrom: null,
          priceTo: null,
          durationMinutes: minutes,
        },
      ],
    }),
  );
}

test("слоты и запись берут длительность приёма у врача, а не из каталога", async () => {
  await useStaffDuration(90);

  const slots = await listAvailableSlots(PRIMARY_CLINIC_ID, 30, 3, workday(2), {
    serviceId: "service_consultation",
  });
  assert.ok(slots.length);
  for (const slot of slots) {
    assert.equal(Date.parse(slot.endsAt) - Date.parse(slot.startsAt), 90 * 60_000);
  }

  const send = (message: string) =>
    processPatientMessage({
      clinicId: PRIMARY_CLINIC_ID,
      conversationId: CONVERSATION_ID,
      patientName: "Пациент",
      patientPhone: PHONE,
      message,
    });
  await send("Можно записаться на консультацию?");
  await send("1");
  const confirmed = await send("да");
  assert.match(confirmed.text, /Запись подтверждена/);

  const created = (await dentalRepository.listAppointments(PRIMARY_CLINIC_ID)).find(
    (item) => item.patientPhone === PHONE,
  );
  assert.ok(created);
  assert.equal(Date.parse(created.endsAt) - Date.parse(created.startsAt), 90 * 60_000);
});

test("явно заданная длительность не подменяется длительностью врача", async () => {
  await useStaffDuration(90);

  const [slot] = await listAvailableSlots(PRIMARY_CLINIC_ID, 45, 1, workday(2), {
    serviceId: "service_consultation",
    fixedDuration: true,
  });
  assert.equal(Date.parse(slot.endsAt) - Date.parse(slot.startsAt), 45 * 60_000);
});

test("запись «ждёт подтверждения» занимает время", async () => {
  const [slot] = await listAvailableSlots(PRIMARY_CLINIC_ID, 30, 1, workday(3), {
    serviceId: "service_consultation",
  });
  const pending = await dentalRepository.createAppointment(PRIMARY_CLINIC_ID, {
    patientName: "Другой пациент",
    patientPhone: "77001119988",
    serviceId: "service_consultation",
    startsAt: slot.startsAt,
    endsAt: slot.endsAt,
    source: "admin",
  });
  await dentalRepository.updateAppointment(PRIMARY_CLINIC_ID, pending.id, { status: "pending" });

  const offered = await listAvailableSlots(PRIMARY_CLINIC_ID, 30, 10, workday(3), {
    serviceId: "service_consultation",
    dateOnly: true,
  });
  assert.ok(!offered.some((item) => item.startsAt === slot.startsAt));

  const check = await checkAppointmentSlot(PRIMARY_CLINIC_ID, {
    serviceId: "service_consultation",
    startsAt: slot.startsAt,
    endsAt: slot.endsAt,
  });
  assert.equal(check.ok, false);
});
