/**
 * Отсутствие врача.
 *
 * Разовый выходной закрывает день всей клиники. Когда не придёт один врач,
 * остальные принимают как обычно, поэтому отсутствие — отдельное исключение
 * `staff_absence` со ссылкой на сотрудника.
 *
 * Что делает отметка:
 *  1. закрывает слоты врача на эти даты (`slots.ts`: поиск и проверка записи);
 *  2. показывает затронутые записи — подтверждённые и ждущие подтверждения;
 *  3. приостанавливает напоминания на старое время.
 *
 * Пауза напоминаний не хранится отдельным флагом: она вычисляется из самого
 * отсутствия. Пока запись стоит на день отсутствия своего врача, напоминание
 * по ней не уходит. Администратор решает: переносит запись (новое время или
 * другой врач — пауза снимается сама), отменяет её или удаляет отсутствие
 * (врач всё-таки придёт). Отдельного «снять паузу» нет, значит, и забытой
 * паузы не бывает.
 */

import { dentalRepository } from "@/lib/data/repository";
import { dateKey } from "@/lib/booking/slots";
import type { Appointment, AvailabilityException } from "@/lib/domain-types";

export type StaffAbsence = AvailabilityException & {
  type: "staff_absence";
  staffId: string;
};

export type AbsenceInput = {
  staffId: string;
  startDate: string;
  endDate: string;
  reason: string;
};

export function isStaffAbsence(item: AvailabilityException): item is StaffAbsence {
  return item.type === "staff_absence" && Boolean(item.staffId);
}

/** Запись стоит на день отсутствия своего врача. */
export function appointmentHitByAbsence(
  appointment: Appointment,
  absence: StaffAbsence,
  timeZone: string,
): boolean {
  if (appointment.status === "cancelled") return false;
  if (appointment.staffId !== absence.staffId) return false;
  const day = dateKey(new Date(appointment.startsAt), timeZone);
  return day >= absence.startDate && day <= absence.endDate;
}

/**
 * Записи, которые отсутствие оставило без врача. Прошедшие не в счёт: пациент
 * на них уже приходил (или не приходил), переносить там нечего.
 */
export function affectedAppointments(
  appointments: Appointment[],
  absence: StaffAbsence,
  timeZone: string,
  now = new Date(),
): Appointment[] {
  return appointments
    .filter(
      (item) =>
        Date.parse(item.startsAt) > now.getTime() &&
        appointmentHitByAbsence(item, absence, timeZone),
    )
    .toSorted((left, right) => left.startsAt.localeCompare(right.startsAt));
}

/** Напоминание по записи приостановлено до решения администратора. */
export function reminderOnHold(
  appointment: Appointment,
  absences: StaffAbsence[],
  timeZone: string,
): boolean {
  return absences.some((absence) => appointmentHitByAbsence(appointment, absence, timeZone));
}

export async function listStaffAbsences(clinicId: string): Promise<StaffAbsence[]> {
  return (await dentalRepository.listAvailabilityExceptions(clinicId)).filter(isStaffAbsence);
}

/** Отсутствия клиники и её часовой пояс — всё, что нужно, чтобы судить о паузе. */
export async function loadReminderHolds(clinicId: string): Promise<{
  absences: StaffAbsence[];
  timeZone: string;
}> {
  const [absences, clinic] = await Promise.all([
    listStaffAbsences(clinicId),
    dentalRepository.getClinic(clinicId),
  ]);
  return { absences, timeZone: clinic.timezone };
}

export class AbsenceError extends Error {}

export interface AbsenceWithAffected {
  absence: StaffAbsence;
  affected: Appointment[];
}

export async function markStaffAbsent(
  clinicId: string,
  input: AbsenceInput,
  now = new Date(),
): Promise<AbsenceWithAffected> {
  if (input.endDate < input.startDate) {
    throw new AbsenceError("Дата окончания раньше даты начала.");
  }
  const staff = (await dentalRepository.listStaff(clinicId)).find(
    (item) => item.id === input.staffId,
  );
  if (!staff) throw new AbsenceError("Врач не найден в этой клинике.");

  const created = await dentalRepository.addAvailabilityException(clinicId, {
    type: "staff_absence",
    staffId: staff.id,
    startDate: input.startDate,
    endDate: input.endDate,
    startTime: null,
    endTime: null,
    reason: input.reason,
  });
  const absence = created as StaffAbsence;
  const clinic = await dentalRepository.getClinic(clinicId);
  const affected = affectedAppointments(
    await dentalRepository.listAppointments(clinicId),
    absence,
    clinic.timezone,
    now,
  );
  return { absence, affected };
}

/** Все отсутствия, которые ещё не закончились, вместе с затронутыми записями. */
export async function listAbsencesWithAffected(
  clinicId: string,
  now = new Date(),
): Promise<AbsenceWithAffected[]> {
  const [{ absences, timeZone }, appointments] = await Promise.all([
    loadReminderHolds(clinicId),
    dentalRepository.listAppointments(clinicId),
  ]);
  const today = dateKey(now, timeZone);
  return absences
    .filter((item) => item.endDate >= today)
    .toSorted((left, right) => left.startDate.localeCompare(right.startDate))
    .map((absence) => ({
      absence,
      affected: affectedAppointments(appointments, absence, timeZone, now),
    }));
}

/** Врач всё-таки придёт: слоты открываются, напоминания по записям возобновляются. */
export async function endStaffAbsence(clinicId: string, id: string): Promise<boolean> {
  const absence = (await listStaffAbsences(clinicId)).find((item) => item.id === id);
  if (!absence) return false;
  return dentalRepository.deleteAvailabilityException(clinicId, id);
}
