import { randomUUID } from "node:crypto";
import { dentalRepository } from "@/lib/data/repository";
import { PRIMARY_CLINIC_ID } from "@/lib/data/clinic";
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

export async function listDashboardServices(): Promise<DashboardService[]> {
  const services = await dentalRepository.listServices(PRIMARY_CLINIC_ID);
  return services.map(toDashboardService);
}

export async function saveDashboardService(
  input: ServiceInput,
  id = `service_${randomUUID()}`,
): Promise<DashboardService> {
  const existing = (await dentalRepository.listServices(PRIMARY_CLINIC_ID)).find(
    (item) => item.id === id,
  );

  const priceType: DentalService["priceType"] =
    !input.isActive && input.price.amount === null && input.price.minAmount === null
      ? "after_exam"
      : input.price.type;

  const saved = await dentalRepository.upsertService(PRIMARY_CLINIC_ID, {
    id,
    clinicId: PRIMARY_CLINIC_ID,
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

export async function getDashboardSchedule(): Promise<Schedule> {
  const [rules, exceptions] = await Promise.all([
    dentalRepository.listAvailability(PRIMARY_CLINIC_ID),
    dentalRepository.listAvailabilityExceptions(PRIMARY_CLINIC_ID),
  ]);

  return {
    // День, которого нет в базе, — выходной. Экран расписания всегда показывает
    // все семь дней, иначе неделя выглядит обрезанной.
    rules: toDashboardWeek(rules),
    // Отпуска живут на отдельном экране и в отдельном endpoint'е — в расписании
    // они не показываются, чтобы не дублировать одну запись в двух местах.
    exceptions: exceptions
      .filter((item) => item.type !== "vacation")
      .map(toDashboardException),
  };
}

export async function saveDashboardSchedule(rules: DashboardRule[]): Promise<Schedule> {
  for (const rule of rules) {
    const interval = rule.intervals[0] ?? { start: "09:00", end: "18:00" };
    const pause = rule.breaks[0] ?? null;
    const dayOfWeek = toDomainDay(rule.weekday);
    const existing = (await dentalRepository.listAvailability(PRIMARY_CLINIC_ID)).find(
      (item) => item.dayOfWeek === dayOfWeek,
    );

    await dentalRepository.upsertAvailabilityByDay(PRIMARY_CLINIC_ID, {
      id: existing?.id ?? `availability_${dayOfWeek}`,
      clinicId: PRIMARY_CLINIC_ID,
      dayOfWeek,
      enabled: rule.isWorkingDay,
      startTime: interval.start,
      endTime: interval.end,
      breakStart: pause?.start ?? null,
      breakEnd: pause?.end ?? null,
      slotMinutes: existing?.slotMinutes ?? 30,
    });
  }
  return getDashboardSchedule();
}

export async function saveDashboardException(
  input: AvailabilityExceptionInput,
): Promise<DashboardException> {
  const created = await dentalRepository.addAvailabilityException(PRIMARY_CLINIC_ID, {
    type: input.type,
    startDate: input.date,
    endDate: input.date,
    startTime: input.range?.start ?? null,
    endTime: input.range?.end ?? null,
    reason: input.reason,
  });
  return toDashboardException(created);
}

export async function deleteDashboardException(id: string): Promise<boolean> {
  return dentalRepository.deleteAvailabilityException(PRIMARY_CLINIC_ID, id);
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

export async function getDashboardSettings(): Promise<DashboardAgentSettings> {
  return toDashboardSettings(await dentalRepository.getAgentSettings(PRIMARY_CLINIC_ID));
}

export async function saveDashboardSettings(
  input: AgentSettingsInput,
): Promise<DashboardAgentSettings> {
  const saved = await dentalRepository.updateAgentSettings(PRIMARY_CLINIC_ID, {
    mode: input.mode === "auto" ? "automatic" : input.mode,
    language: input.language,
    tone: input.tone === "friendly" ? "warm" : input.tone,
    greeting: input.greetingText,
    emergencyText: input.emergencyText,
  });
  return toDashboardSettings(saved);
}
