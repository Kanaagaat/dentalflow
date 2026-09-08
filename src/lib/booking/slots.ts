import { dentalRepository } from "@/lib/data/repository";
import type { AvailableSlot } from "@/lib/domain-types";

function dateKey(date: Date, timeZone: string): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(date);
  const value = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return `${value.year}-${value.month}-${value.day}`;
}

function timeZoneOffset(date: Date, timeZone: string): number {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  }).formatToParts(date);
  const value = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  const localAsUtc = Date.UTC(
    Number(value.year),
    Number(value.month) - 1,
    Number(value.day),
    Number(value.hour),
    Number(value.minute),
    Number(value.second),
  );
  return localAsUtc - date.getTime();
}

function zonedDate(date: string, time: string, timeZone: string): Date {
  const [year, month, day] = date.split("-").map(Number);
  const [hour, minute] = time.split(":").map(Number);
  const guess = new Date(Date.UTC(year, month - 1, day, hour, minute));
  const offset = timeZoneOffset(guess, timeZone);
  return new Date(guess.getTime() - offset);
}

function minutes(time: string): number {
  const [hour, minute] = time.split(":").map(Number);
  return hour * 60 + minute;
}

function toTime(value: number): string {
  const hour = Math.floor(value / 60);
  const minute = value % 60;
  return `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`;
}

function overlaps(start: Date, end: Date, existingStart: string, existingEnd: string) {
  return start.getTime() < new Date(existingEnd).getTime() && end.getTime() > new Date(existingStart).getTime();
}

export async function listAvailableSlots(
  clinicId: string,
  durationMinutes = 60,
  limit = 5,
  fromDate?: string,
): Promise<AvailableSlot[]> {
  // Один параллельный заход в базу вместо четырёх последовательных: подбор слотов
  // стоит на пути ответа пациенту, и лишние round-trip'ы здесь видны как задержка.
  const [clinic, rules, allAppointments, exceptions] = await Promise.all([
    dentalRepository.getClinic(clinicId),
    dentalRepository.listAvailability(clinicId),
    dentalRepository.listAppointments(clinicId),
    dentalRepository.listAvailabilityExceptions(clinicId),
  ]);
  const appointments = allAppointments.filter((item) => item.status === "confirmed");
  const slots: AvailableSlot[] = [];
  const now = new Date();
  const cursor = fromDate ? zonedDate(fromDate, "00:00", clinic.timezone) : now;

  // Look far enough past a typical two-week vacation to still offer useful dates.
  for (let dayOffset = 0; dayOffset < 60 && slots.length < limit; dayOffset += 1) {
    const day = new Date(cursor);
    day.setUTCDate(day.getUTCDate() + dayOffset);
    const key = dateKey(day, clinic.timezone);
    const weekday = new Date(`${key}T12:00:00Z`).getUTCDay();
    const dayExceptions = exceptions.filter(
      (item) => item.startDate <= key && item.endDate >= key,
    );
    if (dayExceptions.some((item) => item.type === "vacation" || item.type === "day_off")) {
      continue;
    }
    const rule = rules.find((item) => item.dayOfWeek === weekday && item.enabled);
    const periods: Array<{ start: number; end: number; respectsBreak: boolean }> = [];
    if (rule) {
      periods.push({
        start: minutes(rule.startTime),
        end: minutes(rule.endTime),
        respectsBreak: true,
      });
    }
    for (const exception of dayExceptions) {
      if (exception.type === "extra_hours" && exception.startTime && exception.endTime) {
        periods.push({
          start: minutes(exception.startTime),
          end: minutes(exception.endTime),
          respectsBreak: false,
        });
      }
    }
    if (periods.length === 0) continue;

    const breakStart = rule?.breakStart ? minutes(rule.breakStart) : null;
    const breakEnd = rule?.breakEnd ? minutes(rule.breakEnd) : null;
    const slotStep = rule?.slotMinutes ?? 30;

    for (const period of periods) {
      for (let value = period.start; value + durationMinutes <= period.end; value += slotStep) {
        const slotEnd = value + durationMinutes;
        if (
          period.respectsBreak &&
          breakStart !== null &&
          breakEnd !== null &&
          value < breakEnd &&
          slotEnd > breakStart
        ) {
          continue;
        }
        const start = zonedDate(key, toTime(value), clinic.timezone);
        const end = zonedDate(key, toTime(slotEnd), clinic.timezone);
        const blockedByException = dayExceptions.some((item) => {
          if (item.type !== "time_block" || !item.startTime || !item.endTime) return false;
          return value < minutes(item.endTime) && slotEnd > minutes(item.startTime);
        });
        if (blockedByException) continue;
        if (start.getTime() <= now.getTime() + 30 * 60_000) continue;
        if (appointments.some((item) => overlaps(start, end, item.startsAt, item.endsAt))) continue;
        if (slots.some((item) => item.startsAt === start.toISOString())) continue;

        slots.push({
          startsAt: start.toISOString(),
          endsAt: end.toISOString(),
          label: new Intl.DateTimeFormat("ru-RU", {
            timeZone: clinic.timezone,
            weekday: "short",
            day: "numeric",
            month: "short",
            hour: "2-digit",
            minute: "2-digit",
          }).format(start),
        });
        if (slots.length >= limit) break;
      }
      if (slots.length >= limit) break;
    }
  }
  return slots;
}
