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

export function listAvailableSlots(
  clinicId: string,
  durationMinutes = 60,
  limit = 5,
  fromDate?: string,
): AvailableSlot[] {
  const clinic = dentalRepository.getClinic(clinicId);
  const rules = dentalRepository.listAvailability(clinicId);
  const appointments = dentalRepository
    .listAppointments(clinicId)
    .filter((item) => item.status === "confirmed");
  const exceptions = dentalRepository.listAvailabilityExceptions(clinicId);
  const slots: AvailableSlot[] = [];
  const now = new Date();
  const cursor = fromDate ? zonedDate(fromDate, "00:00", clinic.timezone) : now;

  for (let dayOffset = 0; dayOffset < 14 && slots.length < limit; dayOffset += 1) {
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
    if (!rule) continue;

    const dayStart = minutes(rule.startTime);
    const dayEnd = minutes(rule.endTime);
    const breakStart = rule.breakStart ? minutes(rule.breakStart) : null;
    const breakEnd = rule.breakEnd ? minutes(rule.breakEnd) : null;

    for (let value = dayStart; value + durationMinutes <= dayEnd; value += rule.slotMinutes) {
      const slotEnd = value + durationMinutes;
      if (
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
  }
  return slots;
}
