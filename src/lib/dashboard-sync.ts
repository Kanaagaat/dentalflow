import { dentalRepository } from "@/lib/data/repository";
import { DEMO_CLINIC_ID } from "@/lib/data/seed";
import type {
  AgentSettings as DashboardAgentSettings,
  AvailabilityException as DashboardAvailabilityException,
  AvailabilityRule as DashboardAvailabilityRule,
  Service as DashboardService,
} from "@/lib/types";
import type {
  AgentSettings,
  DentalService,
} from "@/lib/domain-types";

const CORE_SERVICE_IDS: Record<string, string> = {
  "svc-consultation": "service_consultation",
  "svc-hygiene": "service_hygiene",
  "svc-caries": "service_therapy",
  "svc-extraction": "service_extraction",
  "svc-implant": "service_implant",
  "svc-braces": "service_braces",
};

export function syncDashboardService(service: DashboardService): DentalService {
  const id = CORE_SERVICE_IDS[service.id] ?? `dashboard_${service.id}`;
  const existing = dentalRepository
    .listServices(DEMO_CLINIC_ID)
    .find((item) => item.id === id);

  const priceType =
    !service.isActive && service.price.amount === null && service.price.minAmount === null
      ? "after_exam"
      : service.price.type;

  return dentalRepository.upsertService(DEMO_CLINIC_ID, {
    id,
    clinicId: DEMO_CLINIC_ID,
    name: service.name,
    aliases: existing?.aliases ?? [service.name],
    description: service.description,
    agentNotes: service.agentNotes,
    priceType,
    priceFrom:
      service.price.type === "fixed" ? service.price.amount : service.price.minAmount,
    priceTo:
      service.price.type === "fixed" ? service.price.amount : service.price.maxAmount,
    durationMinutes: Math.max(service.durationMinutes, 30),
    isActive: service.isActive,
    referral: service.referral
      ? {
          serviceName: service.name,
          specialistName: service.referral.specialistName,
          phone: service.referral.phone,
          note: service.referral.message,
        }
      : null,
  });
}

export function syncDashboardSchedule(rules: DashboardAvailabilityRule[]) {
  for (const rule of rules) {
    const existing = dentalRepository
      .listAvailability(DEMO_CLINIC_ID)
      .find((item) => item.dayOfWeek === rule.weekday % 7);
    const interval = rule.intervals[0] ?? { start: "09:00", end: "18:00" };
    const pause = rule.breaks[0] ?? null;
    dentalRepository.upsertAvailabilityByDay(DEMO_CLINIC_ID, {
      id: existing?.id ?? `availability_${rule.weekday % 7}`,
      clinicId: DEMO_CLINIC_ID,
      dayOfWeek: rule.weekday % 7,
      enabled: rule.isWorkingDay,
      startTime: interval.start,
      endTime: interval.end,
      breakStart: pause?.start ?? null,
      breakEnd: pause?.end ?? null,
      slotMinutes: existing?.slotMinutes ?? 30,
    });
  }
}

function dashboardExceptionId(id: string) {
  return `dashboard_exception_${id}`;
}

export function syncDashboardException(exception: DashboardAvailabilityException) {
  return dentalRepository.upsertAvailabilityException(DEMO_CLINIC_ID, {
    id: dashboardExceptionId(exception.id),
    clinicId: DEMO_CLINIC_ID,
    type: exception.type,
    startDate: exception.date,
    endDate: exception.date,
    startTime: exception.range?.start ?? null,
    endTime: exception.range?.end ?? null,
    reason: exception.reason,
  });
}

export function syncDashboardExceptions(exceptions: DashboardAvailabilityException[]) {
  for (const exception of exceptions) syncDashboardException(exception);
}

export function deleteSyncedDashboardException(id: string) {
  return dentalRepository.deleteAvailabilityException(
    DEMO_CLINIC_ID,
    dashboardExceptionId(id),
  );
}

export function syncDashboardSettings(settings: DashboardAgentSettings): AgentSettings {
  return dentalRepository.updateAgentSettings(DEMO_CLINIC_ID, {
    mode: settings.mode === "auto" ? "automatic" : settings.mode,
    language: settings.language,
    tone: settings.tone === "friendly" ? "warm" : settings.tone,
    greeting: settings.greetingText,
    emergencyText: settings.emergencyText,
  });
}
