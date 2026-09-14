/**
 * Дата рождения в карточке пациента.
 *
 * Поле необязательное, но недостоверное значение хуже пустого: по дате
 * рождения администратор сверяет человека по телефону и считает возраст, и
 * «родился в 2030 году» делает карточку непригодной для обоих.
 *
 * Модуль без серверных зависимостей: одно и то же правило проверяет форма в
 * браузере, маршрут API и оба хранилища.
 */

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

/** Раньше этой даты — почти наверняка опечатка в годе, а не долгожитель. */
export const EARLIEST_BIRTH_DATE = "1900-01-01";

/** `2026-09-14` по местному времени браузера — граница для поля в форме. */
export function localDateKey(now = new Date()): string {
  const month = String(now.getMonth() + 1).padStart(2, "0");
  const day = String(now.getDate()).padStart(2, "0");
  return `${now.getFullYear()}-${month}-${day}`;
}

/**
 * Самое позднее «сегодня» на Земле (UTC+14).
 *
 * Сервер не знает, в каком поясе сидит администратор, а ребёнок, родившийся
 * сегодня по Алматы, ещё «завтрашний» по UTC. Граница с запасом в сутки не
 * пропускает ничего, кроме этого случая.
 */
export function latestBirthDateKey(now = new Date()): string {
  return new Date(now.getTime() + 14 * 60 * 60_000).toISOString().slice(0, 10);
}

/**
 * Причина, по которой дату нельзя сохранить, или null.
 *
 * @param today последний допустимый день в формате `YYYY-MM-DD`.
 */
export function birthDateProblem(value: string, today: string): string | null {
  if (!ISO_DATE.test(value)) return "Дата рождения указана в неверном формате";
  const [year, month, day] = value.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  ) {
    return "Такой даты рождения не существует";
  }
  if (value < EARLIEST_BIRTH_DATE) return "Проверьте год рождения";
  if (value > today) return "Дата рождения не может быть в будущем";
  return null;
}

/** Проверка для хранилища: невозможная дата — отказ с причиной словами. */
export function assertBirthDate(value: string, now = new Date()): void {
  const problem = birthDateProblem(value, latestBirthDateKey(now));
  if (problem) throw new Error(problem);
}
