import { randomUUID } from "node:crypto";
import { dentalRepository } from "@/lib/data/repository";
import type {
  AgentSettings as DashboardAgentSettings,
  AgentSettingsInput,
  AvailabilityException as DashboardException,
  AvailabilityExceptionInput,
  AvailabilityRule as DashboardRule,
  Schedule,
  Service as DashboardService,
  ServiceInput,
  Weekday,
} from "@/lib/types";
import type {
  AgentSettings,
  AvailabilityException,
  DentalService,
} from "@/lib/domain-types";

/**
 * Перевод между моделью админки и доменной моделью.
 *
 * Раньше здесь была односторонняя синхронизация: админка писала в собственное
 * демо-хранилище `_store.ts`, а копия уезжала в репозиторий агента. Две копии
 * расходились, и владелец видел в интерфейсе одно, а пациент получал ответы по
 * другому. Теперь хранилище одно, а этот модуль — только перевод форматов.
 */

/** Админка нумерует дни по ISO (1 — понедельник, 7 — воскресенье), ядро — как JavaScript (0 — воскресенье). */
export function toDomainDay(weekday: Weekday): number {
  return weekday === 7 ? 0 : weekday;
}

export function toDashboardWeekday(dayOfWeek: number): Weekday {
  return (dayOfWeek === 0 ? 7 : dayOfWeek) as Weekday;
}

/**
 * Правило рабочего дня в том виде, в каком его хранит ядро.
 *
 * У клиники и у сотрудника это разные таблицы, но одинаковые поля, и перевод в
 * недельную сетку админки для них один — иначе рабочие часы врача и клиники
 * отображались бы по разным правилам.
 */
export interface DayRuleParts {
  dayOfWeek: number;
  enabled: boolean;
  startTime: string;
  endTime: string;
  breakStart: string | null;
  breakEnd: string | null;
}

/** Семь дней недели для экрана: отсутствующий в хранилище день — выходной. */
export function toDashboardWeek(rules: DayRuleParts[]): DashboardRule[] {
  const byWeekday = new Map(rules.map((rule) => [toDashboardWeekday(rule.dayOfWeek), rule]));
  return ([1, 2, 3, 4, 5, 6, 7] as Weekday[]).map((weekday) => {
    const rule = byWeekday.get(weekday);
    if (!rule) return { weekday, isWorkingDay: false, intervals: [], breaks: [] };
    return {
      weekday,
      isWorkingDay: rule.enabled,
      intervals: rule.enabled ? [{ start: rule.startTime, end: rule.endTime }] : [],
      breaks:
        rule.breakStart && rule.breakEnd
          ? [{ start: rule.breakStart, end: rule.breakEnd }]
          : [],
    };
  });
}

/** Обратный перевод: недельная сетка экрана — в правила ядра. */
export function toDomainWeek(rules: DashboardRule[]): DayRuleParts[] {
  return rules.map((rule) => {
    const interval = rule.intervals[0] ?? { start: "09:00", end: "18:00" };
    const pause = rule.breaks[0] ?? null;
    return {
      dayOfWeek: toDomainDay(rule.weekday),
      enabled: rule.isWorkingDay,
      startTime: interval.start,
      endTime: interval.end,
      breakStart: pause?.start ?? null,
      breakEnd: pause?.end ?? null,
    };
  });
}

// ─── Услуги ────────────────────────────────────────────────────────────────

export function toDashboardService(service: DentalService): DashboardService {
  const fixed = service.priceType === "fixed";
  return {
    id: service.id,
    name: service.name,
    description: service.description,
    agentNotes: service.agentNotes ?? "",
    isActive: service.isActive,
    price: {
      // `after_exam` в модели админки отдельного типа не имеет: это диапазон
      // без границ, и именно так он выглядит на экране — «цена после осмотра».
      type: fixed ? "fixed" : "range",
      amount: fixed ? service.priceFrom : null,
      minAmount: fixed ? null : service.priceFrom,
      maxAmount: fixed ? null : service.priceTo,
      currency: "KZT",
    },
    durationMinutes: service.durationMinutes,
    referral: service.referral
      ? {
          specialistName: service.referral.specialistName,
          phone: service.referral.phone,
          message: service.referral.note,
        }
      : null,
    updatedAt: new Date().toISOString(),
  };
}

export async function listDashboardServices(
  clinicId: string,
): Promise<DashboardService[]> {
  const services = await dentalRepository.listServices(clinicId);
  return services.map(toDashboardService);
}

export async function saveDashboardService(
  clinicId: string,
  input: ServiceInput,
  id = `service_${randomUUID()}`,
): Promise<DashboardService> {
  const existing = (await dentalRepository.listServices(clinicId)).find(
    (item) => item.id === id,
  );

  const priceType: DentalService["priceType"] =
    !input.isActive && input.price.amount === null && input.price.minAmount === null
      ? "after_exam"
      : input.price.type;

  const saved = await dentalRepository.upsertService(clinicId, {
    id,
    clinicId,
    name: input.name,
    // Синонимы — материал распознавания речи пациента, а не поле формы.
    // Их нет в модели админки, поэтому при правке услуги их нельзя потерять.
    aliases: existing?.aliases ?? [input.name],
    description: input.description,
    agentNotes: input.agentNotes ?? existing?.agentNotes ?? "",
    priceType,
    priceFrom:
      input.price.type === "fixed" ? input.price.amount : input.price.minAmount,
    priceTo: input.price.type === "fixed" ? input.price.amount : input.price.maxAmount,
    // Приём короче 15 минут расписание не умеет разложить на слоты. Ноль
    // приходит от неактивной услуги-направления, где длительность не имеет смысла.
    durationMinutes: Math.max(input.durationMinutes, 15),
    isActive: input.isActive,
    referral: input.referral
      ? {
          serviceName: input.name,
          specialistName: input.referral.specialistName,
          phone: input.referral.phone,
          note: input.referral.message,
        }
      : null,
  });

  return toDashboardService(saved);
}

// ─── Расписание ────────────────────────────────────────────────────────────

function toDashboardException(exception: AvailabilityException): DashboardException {
  return {
    id: exception.id,
    date: exception.startDate,
    type: exception.type as DashboardException["type"],
    range:
      exception.startTime && exception.endTime
        ? { start: exception.startTime, end: exception.endTime }
        : null,
    reason: exception.reason,
  };
}

export async function getDashboardSchedule(clinicId: string): Promise<Schedule> {
  const [rules, exceptions] = await Promise.all([
    dentalRepository.listAvailability(clinicId),
    dentalRepository.listAvailabilityExceptions(clinicId),
  ]);

  return {
    // День, которого нет в базе, — выходной. Экран расписания всегда показывает
    // все семь дней, иначе неделя выглядит обрезанной.
    rules: toDashboardWeek(rules),
    // Отпуска живут на отдельном экране и в отдельном endpoint'е — в расписании
    // они не показываются, чтобы не дублировать одну запись в двух местах.
    exceptions: exceptions
      // Отсутствие врача живёт на своей панели и дня клиники не меняет.
      .filter((item) => item.type !== "vacation" && item.type !== "staff_absence")
      .map(toDashboardException),
  };
}

export async function saveDashboardSchedule(
  clinicId: string,
  rules: DashboardRule[],
): Promise<Schedule> {
  for (const rule of rules) {
    const interval = rule.intervals[0] ?? { start: "09:00", end: "18:00" };
    const pause = rule.breaks[0] ?? null;
    const dayOfWeek = toDomainDay(rule.weekday);
    const existing = (await dentalRepository.listAvailability(clinicId)).find(
      (item) => item.dayOfWeek === dayOfWeek,
    );

    await dentalRepository.upsertAvailabilityByDay(clinicId, {
      id: existing?.id ?? `availability_${dayOfWeek}`,
      clinicId,
      dayOfWeek,
      enabled: rule.isWorkingDay,
      startTime: interval.start,
      endTime: interval.end,
      breakStart: pause?.start ?? null,
      breakEnd: pause?.end ?? null,
      slotMinutes: existing?.slotMinutes ?? 30,
    });
  }
  return getDashboardSchedule(clinicId);
}

export async function saveDashboardException(
  clinicId: string,
  input: AvailabilityExceptionInput,
): Promise<DashboardException> {
  const created = await dentalRepository.addAvailabilityException(clinicId, {
    type: input.type,
    startDate: input.date,
    endDate: input.date,
    startTime: input.range?.start ?? null,
    endTime: input.range?.end ?? null,
    reason: input.reason,
  });
  return toDashboardException(created);
}

export async function deleteDashboardException(
  clinicId: string,
  id: string,
): Promise<boolean> {
  return dentalRepository.deleteAvailabilityException(clinicId, id);
}

// ─── Настройки агента ──────────────────────────────────────────────────────

export function toDashboardSettings(settings: AgentSettings): DashboardAgentSettings {
  return {
    mode: settings.mode === "automatic" ? "auto" : settings.mode,
    tone: settings.tone === "warm" ? "friendly" : settings.tone,
    language: settings.language,
    greetingText: settings.greeting,
    emergencyText: settings.emergencyText,
    updatedAt: new Date().toISOString(),
  };
}

export async function getDashboardSettings(
  clinicId: string,
): Promise<DashboardAgentSettings> {
  return toDashboardSettings(await dentalRepository.getAgentSettings(clinicId));
}

export async function saveDashboardSettings(
  clinicId: string,
  input: AgentSettingsInput,
): Promise<DashboardAgentSettings> {
  const saved = await dentalRepository.updateAgentSettings(clinicId, {
    mode: input.mode === "auto" ? "automatic" : input.mode,
    language: input.language,
    tone: input.tone === "friendly" ? "warm" : input.tone,
    greeting: input.greetingText,
    emergencyText: input.emergencyText,
  });
  return toDashboardSettings(saved);
}
