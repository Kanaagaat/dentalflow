import { dentalRepository } from "@/lib/data/repository";
import { PRIMARY_CLINIC_ID, agentSandboxClinicId, sandboxSourceClinicId } from "@/lib/data/clinic";
import type { Appointment } from "@/lib/domain-types";

/**
 * Песочница для страницы «Проверка агента».
 *
 * Агент отвечает по настоящим услугам, ценам и расписанию клиники — иначе
 * проверка не имела бы смысла. Но всё, что он при этом создаёт (запись на приём,
 * переписку, черновик брони), попадает в отдельную клинику. Без этого первая же
 * фраза «запишите меня на завтра в 11» занимала бы реальный слот и добавляла
 * выдуманного пациента в календарь.
 *
 * Копия делается заново на каждый прогон, поэтому правки услуг и расписания
 * попадают в проверку сразу, а прошлый разговор не тянется в следующий.
 */

export interface SandboxSummary {
  /** Сколько услуг доступно агенту — ноль означает, что проверять нечего. */
  services: number;
  /** Есть ли хотя бы один рабочий день: без него агент не предложит время. */
  hasWorkingDays: boolean;
  /** Сколько врачей принимает — ноль означает работу по общему расписанию. */
  staff: number;
  clinicName: string;
}

/**
 * @param clearActivity стереть предыдущий разговор и созданные в нём записи.
 *   Открытие страницы этого не делает — только кнопка «Начать заново», иначе
 *   вторая вкладка обрывала бы диалог, идущий в первой.
 */
export async function prepareAgentSandbox(
  clearActivity: boolean,
  sourceClinicId = PRIMARY_CLINIC_ID,
): Promise<SandboxSummary> {
  const sandboxId = agentSandboxClinicId(sourceClinicId);
  const [clinic, settings, services, availability, exceptions, staff] =
    await Promise.all([
      dentalRepository.getClinic(sourceClinicId),
      dentalRepository.getAgentSettings(sourceClinicId),
      dentalRepository.listServices(sourceClinicId),
      dentalRepository.listAvailability(sourceClinicId),
      dentalRepository.listAvailabilityExceptions(sourceClinicId),
      dentalRepository.listStaff(sourceClinicId),
    ]);

  await dentalRepository.resetSandbox(sandboxId, clinic, settings, {
    clearActivity,
  });

  // Последовательно, а не Promise.all: расписание и услуги ссылаются на клинику,
  // которую предыдущий шаг только что пересоздал.
  //
  // Идентификаторы получают префикс: у услуг, расписания и исключений ключ
  // глобальный, а не составной с клиникой, и копия с исходным id упиралась бы
  // в строку рабочей клиники.
  for (const service of services) {
    await dentalRepository.upsertService(sandboxId, {
      ...service,
      id: `sandbox_${service.id}`,
      clinicId: sandboxId,
    });
  }
  // Сотрудники копируются после услуг: их услуги ссылаются на строки, которые
  // предыдущий цикл только что создал, и идентификаторы услуг тоже с префиксом.
  for (const member of staff) {
    await dentalRepository.upsertStaff(sandboxId, {
      ...member,
      id: `sandbox_${member.id}`,
      clinicId: sandboxId,
      services: member.services.map((rate) => ({
        ...rate,
        serviceId: `sandbox_${rate.serviceId}`,
      })),
    });
  }
  for (const rule of availability) {
    await dentalRepository.upsertAvailabilityByDay(sandboxId, {
      ...rule,
      id: `sandbox_${rule.id}`,
      clinicId: sandboxId,
    });
  }
  for (const exception of exceptions) {
    await dentalRepository.upsertAvailabilityException(sandboxId, {
      ...exception,
      id: `sandbox_${exception.id}`,
      clinicId: sandboxId,
    });
  }

  return {
    services: services.filter((item) => item.isActive).length,
    hasWorkingDays: availability.some((rule) => rule.enabled),
    staff: staff.filter((item) => item.isActive).length,
    clinicName: clinic.name,
  };
}

/**
 * Записи, которые занимают время при подборе слотов.
 *
 * Для рабочей клиники — просто её записи. Для песочницы — ещё и подтверждённые
 * приёмы рабочей клиники: иначе проверка предлагала бы время, уже занятое в
 * настоящем календаре, и владелец не мог бы по ней понять, как агент обходит
 * занятость. Настоящие записи не копируются в песочницу, а читаются при каждом
 * подборе — приём, добавленный в календарь посреди проверки, учитывается сразу.
 *
 * Имя и телефон пациента наружу не отдаются: для занятости нужно только время
 * и врач, а данные настоящих пациентов агенту песочницы ни к чему.
 */
export async function listBusyAppointments(clinicId: string): Promise<Appointment[]> {
  const sourceClinicId = sandboxSourceClinicId(clinicId);
  if (!sourceClinicId) {
    return dentalRepository.listAppointments(clinicId);
  }
  const [own, real] = await Promise.all([
    dentalRepository.listAppointments(clinicId),
    dentalRepository.listAppointments(sourceClinicId),
  ]);
  const occupied = real
    .filter((item) => item.status !== "cancelled")
    .map((item): Appointment => ({
      ...item,
      id: `sandbox_busy_${item.id}`,
      clinicId,
      // Врачи в песочнице скопированы с тем же префиксом, что и здесь.
      staffId: item.staffId ? `sandbox_${item.staffId}` : null,
      patientName: "",
      patientPhone: "",
      notes: null,
    }));
  return [...own, ...occupied];
}

/** Есть ли уже готовая песочница. */
export async function sandboxExists(sourceClinicId = PRIMARY_CLINIC_ID): Promise<boolean> {
  try {
    await dentalRepository.getClinic(agentSandboxClinicId(sourceClinicId));
    return true;
  } catch {
    return false;
  }
}
