/**
 * Отмена и перенос уже созданной записи.
 *
 * Планы меняются чаще, чем появляются: пациент, которому некуда написать «не
 * смогу прийти», просто не приходит, а слот остаётся занятым до конца дня.
 * Поэтому агент умеет не только записывать, но и отменять и переносить — а
 * правила у этих действий те же, что у записи, и лежат они в одном месте:
 * маршрут админки, агент и детерминированный режим не должны расходиться в
 * том, чью запись можно тронуть.
 *
 * Главное правило: пациент управляет только своими записями. Совпадение по
 * номеру телефона — единственный признак «своей» записи, который есть у
 * WhatsApp-диалога, поэтому проверка идёт по нему, а не по идентификатору из
 * сообщения.
 */
import { formatSlotLabel, type ReplyLanguage } from "@/lib/agent/language";
import { checkAppointmentSlot } from "@/lib/booking/slots";
import { phoneKey } from "@/lib/data/phone";
import { dentalRepository } from "@/lib/data/repository";
import { scheduleAppointmentReminder } from "@/lib/reminders/queue";
import { serviceForStaff, staffLabel } from "@/lib/staff/roster";
import type { Appointment } from "@/lib/domain-types";

export type ChangeLanguage = ReplyLanguage;

export interface PatientAppointmentView {
  appointmentId: string;
  serviceId: string;
  serviceName: string;
  staffId: string | null;
  staffName: string | null;
  startsAt: string;
  endsAt: string;
  /** «пн, 15 сент., 10:00» — то, что можно назвать пациенту. */
  label: string;
}

export type AppointmentChangeResult =
  | { ok: true; appointment: PatientAppointmentView }
  | { ok: false; reason: string };

/** Будущие подтверждённые записи этого номера, ближайшая первой. */
export async function listPatientAppointments(
  clinicId: string,
  patientPhone: string,
  language: ChangeLanguage = "ru",
  now = new Date(),
): Promise<PatientAppointmentView[]> {
  const key = phoneKey(patientPhone);
  if (!key) return [];

  const [appointments, services, staff, clinic] = await Promise.all([
    dentalRepository.listAppointments(clinicId),
    dentalRepository.listServices(clinicId),
    dentalRepository.listStaff(clinicId),
    dentalRepository.getClinic(clinicId),
  ]);

  return appointments
    .filter(
      (item) =>
        item.status === "confirmed" &&
        phoneKey(item.patientPhone) === key &&
        new Date(item.startsAt).getTime() > now.getTime(),
    )
    .toSorted((left, right) => left.startsAt.localeCompare(right.startsAt))
    .map((item) => {
      const provider = item.staffId
        ? (staff.find((member) => member.id === item.staffId) ?? null)
        : null;
      return {
        appointmentId: item.id,
        serviceId: item.serviceId,
        serviceName:
          services.find((service) => service.id === item.serviceId)?.name ??
          "Стоматологический приём",
        staffId: item.staffId ?? null,
        staffName: provider ? staffLabel(provider) : null,
        startsAt: item.startsAt,
        endsAt: item.endsAt,
        label: formatSlotLabel(item.startsAt, clinic.timezone, language),
      };
    });
}

/**
 * Запись пациента, которую ещё можно тронуть.
 *
 * Прошедший приём не отменяют и не переносят: он уже состоялся или не
 * состоялся, и то и другое — вопрос к администратору, а не к расписанию.
 */
async function findChangeableAppointment(
  clinicId: string,
  patientPhone: string,
  appointmentId: string,
  now: Date,
): Promise<{ ok: true; appointment: Appointment } | { ok: false; reason: string }> {
  const key = phoneKey(patientPhone);
  const appointment = (await dentalRepository.listAppointments(clinicId)).find(
    (item) => item.id === appointmentId,
  );
  // Пустой ключ — номер без цифр. Совпадением «своей» записи он не считается:
  // иначе такой номер мог бы тронуть любую запись клиники по её идентификатору.
  if (!appointment || !key || phoneKey(appointment.patientPhone) !== key) {
    return { ok: false, reason: "Такой записи у этого номера нет" };
  }
  if (appointment.status === "cancelled") {
    return { ok: false, reason: "Эта запись уже отменена" };
  }
  if (new Date(appointment.startsAt).getTime() <= now.getTime()) {
    return {
      ok: false,
      reason: "Приём уже начался или прошёл — это решает администратор",
    };
  }
  return { ok: true, appointment };
}

async function toView(
  clinicId: string,
  appointment: Appointment,
  language: ChangeLanguage,
): Promise<PatientAppointmentView> {
  const [services, staff, clinic] = await Promise.all([
    dentalRepository.listServices(clinicId),
    dentalRepository.listStaff(clinicId),
    dentalRepository.getClinic(clinicId),
  ]);
  const provider = appointment.staffId
    ? (staff.find((member) => member.id === appointment.staffId) ?? null)
    : null;
  return {
    appointmentId: appointment.id,
    serviceId: appointment.serviceId,
    serviceName:
      services.find((service) => service.id === appointment.serviceId)?.name ??
      "Стоматологический приём",
    staffId: appointment.staffId ?? null,
    staffName: provider ? staffLabel(provider) : null,
    startsAt: appointment.startsAt,
    endsAt: appointment.endsAt,
    label: formatSlotLabel(appointment.startsAt, clinic.timezone, language),
  };
}

export async function cancelPatientAppointment(input: {
  clinicId: string;
  patientPhone: string;
  appointmentId: string;
  language?: ChangeLanguage;
  now?: Date;
}): Promise<AppointmentChangeResult> {
  const now = input.now ?? new Date();
  const found = await findChangeableAppointment(
    input.clinicId,
    input.patientPhone,
    input.appointmentId,
    now,
  );
  if (!found.ok) return found;

  // Запись не удаляется: отменённый приём остаётся в календаре клиники как
  // след обращения, но перестаёт занимать время.
  const cancelled = await dentalRepository.updateAppointment(
    input.clinicId,
    found.appointment.id,
    { status: "cancelled" },
  );
  return {
    ok: true,
    appointment: await toView(input.clinicId, cancelled, input.language ?? "ru"),
  };
}

export async function reschedulePatientAppointment(input: {
  clinicId: string;
  patientPhone: string;
  appointmentId: string;
  startsAt: string;
  /** Врач нового слота. Не передан — приём остаётся у прежнего врача. */
  staffId?: string | null;
  language?: ChangeLanguage;
  now?: Date;
}): Promise<AppointmentChangeResult> {
  const now = input.now ?? new Date();
  const found = await findChangeableAppointment(
    input.clinicId,
    input.patientPhone,
    input.appointmentId,
    now,
  );
  if (!found.ok) return found;
  const appointment = found.appointment;

  const start = new Date(input.startsAt);
  if (Number.isNaN(start.getTime())) {
    return { ok: false, reason: "Некорректное время переноса" };
  }
  if (start.getTime() <= now.getTime()) {
    return { ok: false, reason: "Перенести можно только на будущее время" };
  }

  const [services, staff, clinic] = await Promise.all([
    dentalRepository.listServices(input.clinicId),
    dentalRepository.listStaff(input.clinicId),
    dentalRepository.getClinic(input.clinicId),
  ]);
  const service = services.find((item) => item.id === appointment.serviceId);
  if (!service) return { ok: false, reason: "Услуга записи больше не в каталоге" };

  const staffId = input.staffId === undefined ? appointment.staffId ?? null : input.staffId;
  const provider = staffId ? (staff.find((item) => item.id === staffId) ?? null) : null;
  if (staffId && !provider) return { ok: false, reason: "Такой врач сейчас не принимает" };

  // Длительность берётся у врача нового слота: у другого специалиста тот же
  // приём может занимать больше времени, и перенос «час в час» перекрыл бы
  // его следующего пациента.
  const durationMinutes = serviceForStaff(
    service,
    provider,
    clinic.pricingMode,
  ).durationMinutes;
  const endsAt = new Date(start.getTime() + durationMinutes * 60_000);

  const check = await checkAppointmentSlot(input.clinicId, {
    staffId,
    serviceId: appointment.serviceId,
    startsAt: start.toISOString(),
    endsAt: endsAt.toISOString(),
    ignoreAppointmentId: appointment.id,
  });
  if (!check.ok) return { ok: false, reason: check.reason };

  try {
    const moved = await dentalRepository.updateAppointment(
      input.clinicId,
      appointment.id,
      {
        startsAt: start.toISOString(),
        endsAt: endsAt.toISOString(),
        staffId,
        // Напоминание об отменённом времени уже неактуально: после переноса
        // оно должно уйти заново, иначе пациент получит либо старое время,
        // либо ничего.
        reminderSentAt: null,
        rescheduledAt: now.toISOString(),
      },
    );
    // Будильник старого времени сам поймёт, что звонить рано или уже не к кому;
    // к новому времени нужен свой.
    await scheduleAppointmentReminder(input.clinicId, moved, now);
    return {
      ok: true,
      appointment: await toView(input.clinicId, moved, input.language ?? "ru"),
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : "";
    return {
      ok: false,
      reason: message.includes("занято")
        ? "Это время только что заняли"
        : "Не удалось перенести запись",
    };
  }
}
