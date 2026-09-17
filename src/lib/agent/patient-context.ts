/**
 * Что агент знает о конкретном пациенте.
 *
 * До этого он не знал ничего, кроме последних реплик: пациент, который лечился
 * здесь полгода и записан на четверг, каждый раз начинал разговор как
 * незнакомец. Администратор-человек так себя не ведёт — он помнит и имя, и то,
 * что человек уже был.
 *
 * Профиль собирается по номеру телефона и остаётся в границах одной клиники.
 * Идентификаторов записей здесь нет намеренно: отменять и переносить агент
 * может только то, что получил через `find_my_appointments`, — так подтверждение
 * действия всегда опирается на свежие данные, а не на строку из промпта.
 */
import { phoneKey } from "@/lib/data/phone";
import { dentalRepository } from "@/lib/data/repository";
import { staffLabel } from "@/lib/staff/roster";
import type { StaffMember } from "@/lib/domain-types";

export interface PatientProfile {
  /** Имя, если оно похоже на имя. Номер телефона именем не считается. */
  name: string | null;
  /** «чт, 10 сент., 09:00 — Первичная консультация (Иван Петров)». */
  upcoming: string[];
  /** «12 марта — Лечение кариеса». Последние состоявшиеся приёмы. */
  visits: string[];
}

const VISIT_HISTORY_LIMIT = 3;
const UPCOMING_LIMIT = 3;

/**
 * Имя из профиля WhatsApp пациент задаёт себе сам, и там бывает что угодно —
 * от номера телефона до пустой строки. Такое «имя» лучше не использовать вовсе,
 * чем обращаться к человеку цифрами.
 */
export function usableName(value: string | null | undefined): string | null {
  const name = value?.trim();
  if (!name || name.length < 2 || name.length > 60) return null;
  if (!/\p{L}/u.test(name)) return null;
  if (/^\+?\d[\d\s()-]*$/u.test(name)) return null;
  if (/^пациент/iu.test(name)) return null;
  return name;
}

export async function buildPatientProfile(input: {
  clinicId: string;
  patientPhone: string;
  patientName: string;
  timeZone: string;
  language: "ru" | "kk";
  /** Уже загруженный состав врачей: второй раз запрашивать его незачем. */
  staff: StaffMember[];
  now?: Date;
}): Promise<PatientProfile> {
  const key = phoneKey(input.patientPhone);
  if (!key) return { name: usableName(input.patientName), upcoming: [], visits: [] };

  const [appointments, services] = await Promise.all([
    dentalRepository.listAppointments(input.clinicId),
    dentalRepository.listServices(input.clinicId),
  ]);
  const now = (input.now ?? new Date()).getTime();
  const mine = appointments.filter(
    (item) => item.status === "confirmed" && phoneKey(item.patientPhone) === key,
  );

  const serviceName = (serviceId: string) =>
    services.find((item) => item.id === serviceId)?.name ?? "Приём";
  const provider = (staffId: string | null | undefined) => {
    const found = staffId ? input.staff.find((item) => item.id === staffId) : null;
    return found ? ` (${staffLabel(found)})` : "";
  };

  const dateTime = new Intl.DateTimeFormat(input.language === "kk" ? "kk-KZ" : "ru-RU", {
    timeZone: input.timeZone,
    weekday: "short",
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
  const dateOnly = new Intl.DateTimeFormat(input.language === "kk" ? "kk-KZ" : "ru-RU", {
    timeZone: input.timeZone,
    day: "numeric",
    month: "long",
  });

  const upcoming = mine
    .filter((item) => new Date(item.startsAt).getTime() > now)
    .toSorted((left, right) => left.startsAt.localeCompare(right.startsAt))
    .slice(0, UPCOMING_LIMIT)
    .map(
      (item) =>
        `${dateTime.format(new Date(item.startsAt))} — ${serviceName(item.serviceId)}${provider(item.staffId)}`,
    );

  // Состоявшимся считается приём, время которого прошло: тем же правилом
  // админка помечает записи как «Завершена».
  const visits = mine
    .filter((item) => new Date(item.endsAt).getTime() <= now)
    .toSorted((left, right) => right.startsAt.localeCompare(left.startsAt))
    .slice(0, VISIT_HISTORY_LIMIT)
    .map(
      (item) => `${dateOnly.format(new Date(item.startsAt))} — ${serviceName(item.serviceId)}`,
    );

  // Имя из записи надёжнее профиля WhatsApp, только если запись пришла из
  // самого WhatsApp-диалога — тогда его подтверждал сам пациент. Запись,
  // заведённую администратором (`source: "admin"`), можно оформить на любое
  // имя без проверки, что оно совпадает с владельцем номера, поэтому такие
  // записи не должны переопределять живое имя текущего отправителя.
  const fromAppointment = mine
    .filter((item) => item.source === "whatsapp")
    .toSorted((left, right) => right.startsAt.localeCompare(left.startsAt))[0]?.patientName;

  return {
    name: usableName(fromAppointment) ?? usableName(input.patientName),
    upcoming,
    visits,
  };
}
