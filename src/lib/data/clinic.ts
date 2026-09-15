/**
 * Идентификатор клиники.
 *
 * Продукт пока обслуживает одну клинику, но весь код уже носит `clinicId` через
 * все слои и все запросы к базе фильтруются по нему — поэтому появление второй
 * клиники не потребует переписывать репозиторий, только выдать сессии другой id.
 *
 * Значение намеренно константное, а не из переменной окружения: id записан в
 * строках базы, и его смена на работающем проекте осиротила бы все данные.
 */
export const PRIMARY_CLINIC_ID = "clinic_main";

/**
 * Клиника-песочница для страницы «Проверка агента».
 *
 * Это отдельный арендатор с копией настоящих услуг, цен и расписания. Проверка
 * идёт по тем же данным, что увидит пациент, но всё, что агент во время неё
 * создаёт, — записи на приём и переписка — попадает сюда, а не в рабочую
 * клинику. Иначе первая же фраза «запишите меня на завтра в 11» занимала бы
 * реальный слот в календаре и добавляла выдуманного пациента в список диалогов.
 */
export const SANDBOX_CLINIC_ID = "clinic_sandbox";

const SANDBOX_PREFIX = `${SANDBOX_CLINIC_ID}__`;

/** Each clinic tests its own catalogue; preserve the original sandbox ID. */
export function agentSandboxClinicId(sourceClinicId: string): string {
  if (!sourceClinicId || sandboxSourceClinicId(sourceClinicId)) {
    throw new Error("Песочницу нельзя использовать как исходную клинику");
  }
  return sourceClinicId === PRIMARY_CLINIC_ID
    ? SANDBOX_CLINIC_ID
    : `${SANDBOX_PREFIX}${sourceClinicId}`;
}

export function sandboxSourceClinicId(clinicId: string): string | null {
  if (clinicId === SANDBOX_CLINIC_ID) return PRIMARY_CLINIC_ID;
  return clinicId.startsWith(SANDBOX_PREFIX) && clinicId.length > SANDBOX_PREFIX.length
    ? clinicId.slice(SANDBOX_PREFIX.length)
    : null;
}
