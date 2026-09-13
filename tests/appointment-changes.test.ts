import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import {
  cancelPatientAppointment,
  listPatientAppointments,
  reschedulePatientAppointment,
} from "@/lib/booking/appointment-changes";
import { processPatientMessage } from "@/lib/agent/process-message";
import { listAvailableSlots } from "@/lib/booking/slots";
import { dentalRepository } from "@/lib/data/repository";
import { PRIMARY_CLINIC_ID } from "@/lib/data/clinic";
import { installDemoClinic } from "./fixtures";

/**
 * Отмена и перенос записи из переписки.
 *
 * Пациент, которому некуда написать «не смогу прийти», просто не приходит: слот
 * остаётся занятым, а следующему написавшему агент это время уже не предложит.
 */

const PATIENT_PHONE = "+7 700 555 44 33";

beforeEach(() => {
  installDemoClinic();
  delete process.env.OPENAI_API_KEY;
  delete process.env.AI_GATEWAY_API_KEY;
  delete process.env.VERCEL_OIDC_TOKEN;
});

async function bookConsultation() {
  const [slot] = await listAvailableSlots(PRIMARY_CLINIC_ID, 30, 1, undefined, {
    serviceId: "service_consultation",
  });
  assert.ok(slot, "в демо-клинике должно быть свободное время");
  const appointment = await dentalRepository.createAppointment(PRIMARY_CLINIC_ID, {
    patientName: "Пациент",
    patientPhone: PATIENT_PHONE,
    serviceId: "service_consultation",
    startsAt: slot.startsAt,
    endsAt: slot.endsAt,
    source: "whatsapp",
  });
  return { appointment, slot };
}

test("пациент видит только свои будущие записи", async () => {
  const { appointment } = await bookConsultation();

  const mine = await listPatientAppointments(PRIMARY_CLINIC_ID, "77005554433");
  assert.deepEqual(
    mine.map((item) => item.appointmentId),
    [appointment.id],
  );

  // Номер записан в другом формате, но это тот же пациент.
  assert.equal((await listPatientAppointments(PRIMARY_CLINIC_ID, "87005554433")).length, 1);
  assert.equal((await listPatientAppointments(PRIMARY_CLINIC_ID, "77009999999")).length, 0);
});

test("отменённое время снова предлагается другим пациентам", async () => {
  const { appointment, slot } = await bookConsultation();

  const busy = await listAvailableSlots(PRIMARY_CLINIC_ID, 30, 60, undefined, {
    serviceId: "service_consultation",
  });
  assert.equal(busy.some((item) => item.startsAt === slot.startsAt), false);

  const result = await cancelPatientAppointment({
    clinicId: PRIMARY_CLINIC_ID,
    patientPhone: PATIENT_PHONE,
    appointmentId: appointment.id,
  });
  assert.equal(result.ok, true);

  const free = await listAvailableSlots(PRIMARY_CLINIC_ID, 30, 60, undefined, {
    serviceId: "service_consultation",
  });
  assert.ok(free.some((item) => item.startsAt === slot.startsAt));
});

test("чужую запись отменить нельзя", async () => {
  const { appointment } = await bookConsultation();

  const result = await cancelPatientAppointment({
    clinicId: PRIMARY_CLINIC_ID,
    patientPhone: "+7 700 111 22 33",
    appointmentId: appointment.id,
  });
  assert.equal(result.ok, false);
  assert.equal(
    (await dentalRepository.listAppointments(PRIMARY_CLINIC_ID)).find(
      (item) => item.id === appointment.id,
    )?.status,
    "confirmed",
  );
});

test("перенос оставляет ту же запись и освобождает старое время", async () => {
  const { appointment, slot } = await bookConsultation();
  const target = (
    await listAvailableSlots(PRIMARY_CLINIC_ID, 30, 10, undefined, {
      serviceId: "service_consultation",
    })
  ).find((item) => item.startsAt !== slot.startsAt);
  assert.ok(target);

  const moved = await reschedulePatientAppointment({
    clinicId: PRIMARY_CLINIC_ID,
    patientPhone: PATIENT_PHONE,
    appointmentId: appointment.id,
    startsAt: target.startsAt,
  });
  assert.equal(moved.ok, true);

  const all = await dentalRepository.listAppointments(PRIMARY_CLINIC_ID);
  const mine = all.filter((item) => item.patientPhone === PATIENT_PHONE);
  assert.equal(mine.length, 1, "перенос не должен создавать вторую запись");
  assert.equal(mine[0].id, appointment.id);
  assert.equal(mine[0].startsAt, target.startsAt);
  assert.equal(mine[0].status, "confirmed");
  assert.ok(mine[0].rescheduledAt, "перенос должен остать в истории записи");
});

test("перенос на занятое время отклоняется с причиной", async () => {
  const { appointment, slot } = await bookConsultation();
  // Соседний слот занимает другой пациент. Берём его из расписания, а не из
  // демо-данных: у тех дата «завтра», и в выходной клиники тест падал бы на
  // «клиника не работает» вместо проверяемой причины.
  const target = (
    await listAvailableSlots(PRIMARY_CLINIC_ID, 30, 10, undefined, {
      serviceId: "service_consultation",
    })
  ).find((item) => item.startsAt !== slot.startsAt);
  assert.ok(target);
  await dentalRepository.createAppointment(PRIMARY_CLINIC_ID, {
    patientName: "Другой пациент",
    patientPhone: "+7 700 111 00 11",
    serviceId: "service_consultation",
    startsAt: target.startsAt,
    endsAt: target.endsAt,
    staffId: target.staffId ?? null,
    source: "admin",
  });

  const moved = await reschedulePatientAppointment({
    clinicId: PRIMARY_CLINIC_ID,
    patientPhone: PATIENT_PHONE,
    appointmentId: appointment.id,
    startsAt: target.startsAt,
  });
  assert.equal(moved.ok, false);
  assert.match(moved.ok ? "" : moved.reason, /занят/i);
});

test("подтверждение после выбора слота переносит запись, а не создаёт вторую", async () => {
  const { appointment, slot } = await bookConsultation();
  const conversationId = "wa_77005554433";
  await dentalRepository.ensureConversation(
    PRIMARY_CLINIC_ID,
    conversationId,
    "Пациент",
    PATIENT_PHONE,
  );

  const offered = (
    await listAvailableSlots(PRIMARY_CLINIC_ID, 30, 10, undefined, {
      serviceId: "service_consultation",
    })
  ).filter((item) => item.startsAt !== slot.startsAt);
  assert.ok(offered.length > 0);

  // Так черновик выглядит после list_available_slots с rescheduleAppointmentId.
  await dentalRepository.setBookingDraft(PRIMARY_CLINIC_ID, conversationId, {
    serviceId: "service_consultation",
    offeredSlots: offered,
    selectedStartsAt: offered[0].startsAt,
    rescheduleAppointmentId: appointment.id,
  });

  const reply = await processPatientMessage({
    clinicId: PRIMARY_CLINIC_ID,
    conversationId,
    patientName: "Пациент",
    patientPhone: PATIENT_PHONE,
    message: "да",
  });

  assert.match(reply.text, /перенесена/i);
  const mine = (await dentalRepository.listAppointments(PRIMARY_CLINIC_ID)).filter(
    (item) => item.patientPhone === PATIENT_PHONE,
  );
  assert.equal(mine.length, 1);
  assert.equal(mine[0].startsAt, offered[0].startsAt);
});

test("без модели просьба об отмене уходит администратору, а не в тишину", async () => {
  const reply = await processPatientMessage({
    clinicId: PRIMARY_CLINIC_ID,
    conversationId: "wa_77005554433",
    patientName: "Пациент",
    patientPhone: PATIENT_PHONE,
    message: "хочу отменить запись",
  });

  assert.equal(reply.handoff, true);
  assert.equal(reply.intent, "Отмена записи");
});
