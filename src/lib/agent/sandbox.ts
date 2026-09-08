import { dentalRepository } from "@/lib/data/repository";
import { PRIMARY_CLINIC_ID, SANDBOX_CLINIC_ID } from "@/lib/data/clinic";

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
): Promise<SandboxSummary> {
  const [clinic, settings, services, availability, exceptions, staff] =
    await Promise.all([
      dentalRepository.getClinic(PRIMARY_CLINIC_ID),
      dentalRepository.getAgentSettings(PRIMARY_CLINIC_ID),
      dentalRepository.listServices(PRIMARY_CLINIC_ID),
      dentalRepository.listAvailability(PRIMARY_CLINIC_ID),
      dentalRepository.listAvailabilityExceptions(PRIMARY_CLINIC_ID),
      dentalRepository.listStaff(PRIMARY_CLINIC_ID),
    ]);

  await dentalRepository.resetSandbox(SANDBOX_CLINIC_ID, clinic, settings, {
    clearActivity,
  });

  // Последовательно, а не Promise.all: расписание и услуги ссылаются на клинику,
  // которую предыдущий шаг только что пересоздал.
  //
  // Идентификаторы получают префикс: у услуг, расписания и исключений ключ
  // глобальный, а не составной с клиникой, и копия с исходным id упиралась бы
  // в строку рабочей клиники.
  for (const service of services) {
    await dentalRepository.upsertService(SANDBOX_CLINIC_ID, {
      ...service,
      id: `sandbox_${service.id}`,
      clinicId: SANDBOX_CLINIC_ID,
    });
  }
  // Сотрудники копируются после услуг: их услуги ссылаются на строки, которые
  // предыдущий цикл только что создал, и идентификаторы услуг тоже с префиксом.
  for (const member of staff) {
    await dentalRepository.upsertStaff(SANDBOX_CLINIC_ID, {
      ...member,
      id: `sandbox_${member.id}`,
      clinicId: SANDBOX_CLINIC_ID,
      services: member.services.map((rate) => ({
        ...rate,
        serviceId: `sandbox_${rate.serviceId}`,
      })),
    });
  }
  for (const rule of availability) {
    await dentalRepository.upsertAvailabilityByDay(SANDBOX_CLINIC_ID, {
      ...rule,
      id: `sandbox_${rule.id}`,
      clinicId: SANDBOX_CLINIC_ID,
    });
  }
  for (const exception of exceptions) {
    await dentalRepository.upsertAvailabilityException(SANDBOX_CLINIC_ID, {
      ...exception,
      id: `sandbox_${exception.id}`,
      clinicId: SANDBOX_CLINIC_ID,
    });
  }

  return {
    services: services.filter((item) => item.isActive).length,
    hasWorkingDays: availability.some((rule) => rule.enabled),
    staff: staff.filter((item) => item.isActive).length,
    clinicName: clinic.name,
  };
}

/** Есть ли уже готовая песочница. */
export async function sandboxExists(): Promise<boolean> {
  try {
    await dentalRepository.getClinic(SANDBOX_CLINIC_ID);
    return true;
  } catch {
    return false;
  }
}
