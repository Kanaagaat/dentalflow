import { dentalRepository } from "@/lib/data/repository";
import { listBusyAppointments } from "@/lib/agent/sandbox";
import {
  serviceForStaff,
  staffDayRule,
  staffForService,
  staffLabel,
  staffProvidesService,
} from "@/lib/staff/roster";
import type { AvailableSlot, StaffMember } from "@/lib/domain-types";

export function dateKey(date: Date, timeZone: string): string {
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

/**
 * `2026-09-15` + `14:30` в часовом поясе клиники — момент времени.
 *
 * Экспортируется для формы «Добавить запись»: администратор вводит местное
 * время клиники, а браузер может стоять в другом поясе. Сборка метки на клиенте
 * ставила бы приём в календарь со сдвигом на разницу поясов.
 */
export function clinicDateTime(date: string, time: string, timeZone: string): Date {
  return zonedDate(date, time, timeZone);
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

/**
 * Свободное время клиники.
 *
 * Когда в клинике заведены сотрудники, время считается по каждому врачу
 * отдельно: у терапевта и ортодонта свои часы и свой календарь, и занятое время
 * одного не закрывает приём у другого. Пока сотрудников нет, работает прежнее
 * правило — одно расписание и один поток записей на всю клинику.
 *
 * @param options.serviceId ограничить врачами, которые оказывают эту услугу.
 * @param options.staffId   искать время только у конкретного врача.
 */
export interface SlotSearchOptions {
  serviceId?: string | null;
  staffId?: string | null;
  /** Раньше этой минуты от 00:00 слот не подходит. */
  minStartMinute?: number | null;
  /** Позже этой минуты от 00:00 слот не подходит. */
  maxStartMinute?: number | null;
  /** Не переходить к следующим дням, если пациент сказал «в этот день». */
  dateOnly?: boolean;
  /**
   * Длительность задана вызывающим явно — например, администратор сам указал
   * её в форме записи. Без флага у каждого врача берётся его собственная
   * длительность услуги (режим цен «по врачам»): приём, который у ортодонта
   * идёт 90 минут, не должен бронироваться на 30 по каталогу.
   */
  fixedDuration?: boolean;
}

export async function listAvailableSlots(
  clinicId: string,
  durationMinutes = 60,
  limit = 5,
  fromDate?: string,
  options: SlotSearchOptions = {},
): Promise<AvailableSlot[]> {
  // Один параллельный заход в базу вместо пяти последовательных: подбор слотов
  // стоит на пути ответа пациенту, и лишние round-trip'ы здесь видны как задержка.
  const [clinic, rules, allAppointments, exceptions, allStaff, services] = await Promise.all([
    dentalRepository.getClinic(clinicId),
    dentalRepository.listAvailability(clinicId),
    listBusyAppointments(clinicId),
    dentalRepository.listAvailabilityExceptions(clinicId),
    dentalRepository.listStaff(clinicId),
    dentalRepository.listServices(clinicId),
  ]);
  // Время занимает любая неотменённая запись: «ждёт подтверждения» — это тоже
  // пациент, которому обещали это время.
  const appointments = allAppointments.filter((item) => item.status !== "cancelled");
  const service = options.serviceId
    ? services.find((item) => item.id === options.serviceId)
    : undefined;
  const durationFor = (provider: StaffMember | null): number =>
    !options.fixedDuration && service && provider
      ? serviceForStaff(service, provider, clinic.pricingMode).durationMinutes
      : durationMinutes;

  const activeStaff = allStaff.filter((item) => item.isActive);
  let providers: Array<StaffMember | null>;
  if (options.staffId) {
    const requested = activeStaff.find((item) => item.id === options.staffId);
    // Врача нет, он не работает или не ведёт эту услугу — свободного времени у
    // него нет. Молча подставлять другого нельзя: пациент спрашивал про
    // конкретного, и запись ушла бы не к тому.
    if (!requested) return [];
    if (options.serviceId && !staffProvidesService(requested, options.serviceId)) {
      return [];
    }
    providers = [requested];
  } else if (options.serviceId) {
    const qualified = staffForService(activeStaff, options.serviceId);
    providers = qualified.length > 0 ? qualified : activeStaff.length > 0 ? [] : [null];
  } else {
    providers = activeStaff.length > 0 ? activeStaff : [null];
  }
  if (providers.length === 0) return [];

  const slots: AvailableSlot[] = [];
  const now = new Date();
  const cursor = fromDate ? zonedDate(fromDate, "00:00", clinic.timezone) : now;

  // Look far enough past a typical two-week vacation to still offer useful dates.
  const searchDays = options.dateOnly ? 1 : 60;
  for (let dayOffset = 0; dayOffset < searchDays && slots.length < limit; dayOffset += 1) {
    const day = new Date(cursor);
    day.setUTCDate(day.getUTCDate() + dayOffset);
    const key = dateKey(day, clinic.timezone);
    const weekday = new Date(`${key}T12:00:00Z`).getUTCDay();
    const dayExceptions = exceptions.filter(
      (item) => item.type !== "staff_absence" && item.startDate <= key && item.endDate >= key,
    );
    if (dayExceptions.some((item) => item.type === "vacation" || item.type === "day_off")) {
      continue;
    }
    const absentToday = new Set(
      exceptions
        .filter(
          (item) =>
            item.type === "staff_absence" &&
            item.staffId &&
            item.startDate <= key &&
            item.endDate >= key,
        )
        .map((item) => item.staffId),
    );

    // Слоты дня собираются по всем врачам и только потом сортируются: иначе
    // пациент получил бы пять вариантов первого врача вместо ближайших пяти
    // по времени.
    const dayCandidates: AvailableSlot[] = [];

    for (const provider of providers) {
      // Врач отсутствует — его слоты закрыты, остальные принимают как обычно.
      if (provider && absentToday.has(provider.id)) continue;
      const duration = durationFor(provider);
      const rule = staffDayRule(provider, rules, weekday);
      const periods: Array<{ start: number; end: number; respectsBreak: boolean }> = [];
      if (rule?.enabled) {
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
      // Запись без врача занимает всю клинику: так выглядят записи, созданные
      // до появления сотрудников, и их время предлагать заново нельзя. Когда
      // врачей нет вовсе, занято всё занятое — включая записи к сотруднику,
      // которого только что выключили: его приём никуда не делся.
      const busy = provider
        ? appointments.filter((item) => !item.staffId || item.staffId === provider.id)
        : appointments;

      for (const period of periods) {
        for (let value = period.start; value + duration <= period.end; value += slotStep) {
          const slotEnd = value + duration;
          if (options.minStartMinute !== undefined && options.minStartMinute !== null) {
            if (value < options.minStartMinute) continue;
          }
          if (options.maxStartMinute !== undefined && options.maxStartMinute !== null) {
            if (value > options.maxStartMinute) continue;
          }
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
          if (busy.some((item) => overlaps(start, end, item.startsAt, item.endsAt))) continue;

          dayCandidates.push({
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
            staffId: provider?.id ?? null,
            staffName: provider ? staffLabel(provider) : undefined,
          });
        }
      }
    }

    const sorted = dayCandidates.toSorted((left, right) =>
      left.startsAt.localeCompare(right.startsAt),
    );

    // Сначала — по одному ближайшему времени у каждого врача, которого ещё не
    // предлагали. Без этого пять вариантов подряд доставались бы первому по
    // алфавиту, и пациент даже не узнавал бы, что в клинике есть второй врач.
    const shown = new Set(slots.map((item) => item.staffId ?? ""));
    for (const candidate of sorted) {
      if (slots.length >= limit) break;
      const key = candidate.staffId ?? "";
      if (shown.has(key)) continue;
      // Одно время дважды — с разными врачами — не предлагаем: ответ «запишите
      // на 11:00» стал бы неоднозначным, и выбор врача сделал бы код за
      // пациента. Второму врачу достаётся его следующее свободное время.
      if (slots.some((item) => item.startsAt === candidate.startsAt)) continue;
      slots.push(candidate);
      shown.add(key);
    }

    // Затем добираем ближайшее время. Одно и то же время у двух врачей —
    // один вариант: пациенту нужен выбор времени, а не перечисление кабинетов.
    for (const candidate of sorted) {
      if (slots.length >= limit) break;
      if (slots.some((item) => item.startsAt === candidate.startsAt)) continue;
      slots.push(candidate);
    }
  }

  // Порядок всегда хронологический: первый проход мог поставить более позднее
  // время второго врача раньше, а пациент читает список как «ближайшее сверху».
  return slots.toSorted((left, right) => left.startsAt.localeCompare(right.startsAt));
}

/**
 * Свободное время ближайшего дня с приёмом, начиная с `fromDate`, — ближайшее
 * к названной минуте.
 *
 * Когда на названное время мест нет, обычный поиск отдавал пять самых ранних
 * окон дня: на «ближайшее к 17:33» пациент получал 10:00 и 10:15, хотя
 * свободно было 17:00. Здесь окна сортируются по расстоянию от названного
 * времени, а показываются по порядку дня.
 */
export async function listSlotsNearTime(
  clinicId: string,
  durationMinutes: number,
  limit: number,
  fromDate: string | undefined,
  nearMinute: number,
  options: SlotSearchOptions = {},
): Promise<AvailableSlot[]> {
  const base = { ...options, minStartMinute: null, maxStartMinute: null };
  // День — названный или первый, где вообще есть приём.
  const [first] = await listAvailableSlots(clinicId, durationMinutes, 1, fromDate, base);
  if (!first) return [];
  const clinic = await dentalRepository.getClinic(clinicId);
  const day = dateKey(new Date(first.startsAt), clinic.timezone);
  const all = await listAvailableSlots(clinicId, durationMinutes, 500, day, {
    ...base,
    dateOnly: true,
  });
  const dayStart = zonedDate(day, "00:00", clinic.timezone).getTime();
  const distance = (slot: AvailableSlot) =>
    Math.abs((new Date(slot.startsAt).getTime() - dayStart) / 60_000 - nearMinute);
  return all
    .toSorted((left, right) => distance(left) - distance(right))
    .slice(0, limit)
    .toSorted((left, right) => left.startsAt.localeCompare(right.startsAt));
}

/** Середина границ времени — точка, к которой ищется ближайшее окно. */
export function nearMinuteOf(bounds: {
  minStartMinute?: number | null;
  maxStartMinute?: number | null;
}): number | null {
  const min = bounds.minStartMinute ?? null;
  const max = bounds.maxStartMinute ?? null;
  if (min === null && max === null) return null;
  if (min === null) return max;
  if (max === null) return min;
  return Math.round((min + max) / 2);
}

/**
 * Годится ли выбранное администратором время для записи.
 *
 * `listAvailableSlots` предлагает время само; здесь время приходит извне — его
 * выбрал человек в форме «Добавить запись». Проверки те же самые, поэтому и
 * живут рядом: рабочий день врача, перерыв, отпуска и блокировки, занятое время.
 *
 * Пересечение всё равно ловит ограничение базы — админка и вебхук пишут
 * параллельно, и между `select` и `insert` остаётся окно. Эта проверка нужна
 * не вместо него, а до него: она называет причину по-русски, тогда как база
 * умеет только отказать.
 */
export interface SlotCheckInput {
  staffId?: string | null;
  serviceId: string;
  startsAt: string;
  endsAt: string;
  /**
   * Переносимая запись. Своё прежнее время не должно мешать переносу: без этого
   * сдвиг приёма на полчаса вперёд отказывал бы сам себе как «время занято».
   */
  ignoreAppointmentId?: string | null;
}

/**
 * Разбор отказа для формы «Новая запись».
 *
 * Администратору мало слова «занято»: он держит трубку и должен сказать
 * пациенту, чьё это время, когда оно освободится и что предложить взамен.
 * Поэтому отказ возвращает не только фразу, но и её части — экран собирает из
 * них объяснение и кнопки со свободным временем.
 */
export type SlotConflict =
  | {
      kind: "busy";
      /** Время, которое выбрал администратор, в часах клиники. */
      at: string;
      /** Когда чужой приём заканчивается — ближайшее время, которое можно занять. */
      until: string;
      /** Пустое имя приходит из песочницы: там чужие записи обезличены. */
      patientName: string;
      staffName: string | null;
    }
  | { kind: "break"; start: string; end: string }
  | { kind: "blocked"; start: string; end: string; reason: string | null }
  | { kind: "closed"; reason: string | null }
  | { kind: "absent"; staffName: string; reason: string | null }
  | {
      kind: "off_hours";
      staffName: string | null;
      workingStart: string | null;
      workingEnd: string | null;
    };

export type SlotCheck =
  | { ok: true }
  | { ok: false; reason: string; conflict?: SlotConflict };

export async function checkAppointmentSlot(
  clinicId: string,
  input: SlotCheckInput,
): Promise<SlotCheck> {
  const start = new Date(input.startsAt);
  const end = new Date(input.endsAt);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) {
    return { ok: false, reason: "Некорректная дата или время приёма." };
  }
  if (end.getTime() <= start.getTime()) {
    return { ok: false, reason: "Приём заканчивается раньше, чем начинается." };
  }

  const [clinic, rules, allAppointments, exceptions, allStaff, services] =
    await Promise.all([
      dentalRepository.getClinic(clinicId),
      dentalRepository.listAvailability(clinicId),
      listBusyAppointments(clinicId),
      dentalRepository.listAvailabilityExceptions(clinicId),
      dentalRepository.listStaff(clinicId),
      dentalRepository.listServices(clinicId),
    ]);

  if (!services.some((item) => item.id === input.serviceId)) {
    return { ok: false, reason: "Услуга не найдена в каталоге клиники." };
  }

  const activeStaff = allStaff.filter((item) => item.isActive);
  let provider: StaffMember | null = null;
  if (input.staffId) {
    const requested = allStaff.find((item) => item.id === input.staffId);
    if (!requested) return { ok: false, reason: "Врач не найден в этой клинике." };
    if (!requested.isActive) {
      return { ok: false, reason: "Врач отключён — записать к нему нельзя." };
    }
    if (!staffProvidesService(requested, input.serviceId)) {
      return { ok: false, reason: `${staffLabel(requested)} не оказывает эту услугу.` };
    }
    provider = requested;
  } else if (activeStaff.length > 0) {
    // Врачи заведены, значит у каждого своё расписание и свой календарь. Без
    // выбранного врача запись заняла бы всю клинику и закрыла бы время всем.
    return { ok: false, reason: "Выберите врача: в клинике заведены сотрудники." };
  }

  const key = dateKey(start, clinic.timezone);
  // Приём, переходящий через полночь по времени клиники, расписанием дня не
  // описывается — правило заканчивается вместе с днём.
  if (dateKey(new Date(end.getTime() - 1), clinic.timezone) !== key) {
    return { ok: false, reason: "Приём не должен переходить на следующий день." };
  }

  const weekday = new Date(`${key}T12:00:00Z`).getUTCDay();
  const dayExceptions = exceptions.filter(
    (item) => item.type !== "staff_absence" && item.startDate <= key && item.endDate >= key,
  );
  const closed = dayExceptions.find(
    (item) => item.type === "vacation" || item.type === "day_off",
  );
  if (closed) {
    return {
      ok: false,
      reason: closed.reason
        ? `В этот день клиника не принимает: ${closed.reason}.`
        : "В этот день клиника не принимает.",
      conflict: { kind: "closed", reason: closed.reason || null },
    };
  }

  const absence = provider
    ? exceptions.find(
        (item) =>
          item.type === "staff_absence" &&
          item.staffId === provider.id &&
          item.startDate <= key &&
          item.endDate >= key,
      )
    : undefined;
  if (absence && provider) {
    return {
      ok: false,
      reason: `${staffLabel(provider)} в этот день отсутствует.`,
      conflict: {
        kind: "absent",
        staffName: staffLabel(provider),
        reason: absence.reason || null,
      },
    };
  }

  // Смещение считается от начала дня клиники, а не от UTC: иначе приём в 09:00
  // по Алматы проверялся бы против правила, записанного в местных часах.
  const dayStart = zonedDate(key, "00:00", clinic.timezone).getTime();
  const startMinutes = Math.round((start.getTime() - dayStart) / 60_000);
  const endMinutes = Math.round((end.getTime() - dayStart) / 60_000);

  const rule = staffDayRule(provider, rules, weekday);
  const periods: Array<{ start: number; end: number; respectsBreak: boolean }> = [];
  if (rule?.enabled) {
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

  const period = periods.find(
    (item) => startMinutes >= item.start && endMinutes <= item.end,
  );
  if (!period) {
    const working = rule?.enabled
      ? ` Рабочие часы: ${rule.startTime}–${rule.endTime}.`
      : "";
    return {
      ok: false,
      reason: provider
        ? `${staffLabel(provider)} в это время не принимает.${working}`
        : `Клиника в это время не работает.${working}`,
      conflict: {
        kind: "off_hours",
        staffName: provider ? staffLabel(provider) : null,
        workingStart: rule?.enabled ? rule.startTime : null,
        workingEnd: rule?.enabled ? rule.endTime : null,
      },
    };
  }

  if (
    period.respectsBreak &&
    rule?.breakStart &&
    rule.breakEnd &&
    startMinutes < minutes(rule.breakEnd) &&
    endMinutes > minutes(rule.breakStart)
  ) {
    return {
      ok: false,
      reason: `Приём попадает на перерыв ${rule.breakStart}–${rule.breakEnd}.`,
      conflict: { kind: "break", start: rule.breakStart, end: rule.breakEnd },
    };
  }

  const blocked = dayExceptions.find((item) => {
    if (item.type !== "time_block" || !item.startTime || !item.endTime) return false;
    return startMinutes < minutes(item.endTime) && endMinutes > minutes(item.startTime);
  });
  if (blocked) {
    return {
      ok: false,
      reason: blocked.reason
        ? `Время закрыто: ${blocked.reason}.`
        : `Время закрыто с ${blocked.startTime} до ${blocked.endTime}.`,
      conflict: {
        kind: "blocked",
        start: blocked.startTime ?? "",
        end: blocked.endTime ?? "",
        reason: blocked.reason || null,
      },
    };
  }

  // Занятое время считается по врачу — так же, как исключающее ограничение в
  // базе. Запись без врача занимает всю клинику: такие остались от времён, когда
  // сотрудников ещё не заводили.
  const busy = allAppointments.filter((item) => {
    if (item.status === "cancelled") return false;
    if (item.id === input.ignoreAppointmentId) return false;
    if (!provider) return true;
    return !item.staffId || item.staffId === provider.id;
  });
  const conflict = busy.find((item) => overlaps(start, end, item.startsAt, item.endsAt));
  if (conflict) {
    const clock = new Intl.DateTimeFormat("ru-RU", {
      timeZone: clinic.timezone,
      hour: "2-digit",
      minute: "2-digit",
    });
    const at = clock.format(new Date(conflict.startsAt));
    const until = clock.format(new Date(conflict.endsAt));
    return {
      ok: false,
      reason: `Это время уже занято: приём в ${at}.`,
      conflict: {
        kind: "busy",
        at: clock.format(start),
        until,
        patientName: conflict.patientName,
        staffName: provider ? staffLabel(provider) : null,
      },
    };
  }

  return { ok: true };
}
