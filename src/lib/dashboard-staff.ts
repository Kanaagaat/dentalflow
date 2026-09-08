import { randomUUID } from "node:crypto";
import { dentalRepository } from "@/lib/data/repository";
import { PRIMARY_CLINIC_ID } from "@/lib/data/clinic";
import { toDashboardWeek, toDomainWeek } from "@/lib/dashboard-catalog";
import type {
  ClinicProfile,
  ClinicProfileInput,
  ServicePrice,
  StaffInput,
  StaffMember as DashboardStaff,
  StaffServiceRate as DashboardRate,
} from "@/lib/types";
import type {
  StaffAvailabilityRule,
  StaffMember,
  StaffServiceRate,
} from "@/lib/domain-types";

/**
 * Настройки клиники и сотрудники для админки.
 *
 * Тот же принцип, что и в `dashboard-catalog`: хранилище одно, а этот модуль —
 * только перевод форматов. Экран настроек не должен знать ни про нумерацию дней
 * в ядре, ни про то, что цена хранится парой «от/до».
 */

// ─── Профиль клиники ───────────────────────────────────────────────────────

export async function getClinicProfile(): Promise<ClinicProfile> {
  const clinic = await dentalRepository.getClinic(PRIMARY_CLINIC_ID);
  return {
    name: clinic.name,
    phone: clinic.phone,
    address: clinic.address,
    timezone: clinic.timezone,
    pricingMode: clinic.pricingMode,
  };
}

export async function saveClinicProfile(
  input: Partial<ClinicProfileInput>,
): Promise<ClinicProfile> {
  await dentalRepository.updateClinic(PRIMARY_CLINIC_ID, {
    ...(input.name === undefined ? {} : { name: input.name.trim() }),
    ...(input.phone === undefined ? {} : { phone: input.phone.trim() }),
    ...(input.address === undefined ? {} : { address: input.address.trim() }),
    ...(input.timezone === undefined ? {} : { timezone: input.timezone }),
    ...(input.pricingMode === undefined ? {} : { pricingMode: input.pricingMode }),
  });
  return getClinicProfile();
}

// ─── Сотрудники ────────────────────────────────────────────────────────────

function toDashboardRate(rate: StaffServiceRate): DashboardRate {
  const price: ServicePrice | null =
    rate.priceType === null
      ? null
      : {
          // `after_exam` в модели админки отдельного типа не имеет: это диапазон
          // без границ — так же, как в общем каталоге услуг.
          type: rate.priceType === "fixed" ? "fixed" : "range",
          amount: rate.priceType === "fixed" ? rate.priceFrom : null,
          minAmount: rate.priceType === "fixed" ? null : rate.priceFrom,
          maxAmount: rate.priceType === "fixed" ? null : rate.priceTo,
          currency: "KZT",
        };
  return {
    serviceId: rate.serviceId,
    price,
    durationMinutes: rate.durationMinutes,
  };
}

function toDomainRate(rate: DashboardRate): StaffServiceRate {
  if (!rate.price) {
    return {
      serviceId: rate.serviceId,
      priceType: null,
      priceFrom: null,
      priceTo: null,
      durationMinutes: rate.durationMinutes,
    };
  }
  const fixed = rate.price.type === "fixed";
  const priceFrom = fixed ? rate.price.amount : rate.price.minAmount;
  const priceTo = fixed ? rate.price.amount : rate.price.maxAmount;
  return {
    serviceId: rate.serviceId,
    // Диапазон без обеих границ — это «цена после осмотра», а не пустая цена.
    priceType: !fixed && priceFrom === null && priceTo === null ? "after_exam" : rate.price.type,
    priceFrom,
    priceTo,
    durationMinutes: rate.durationMinutes,
  };
}

export function toDashboardStaff(staff: StaffMember): DashboardStaff {
  return {
    id: staff.id,
    firstName: staff.firstName,
    lastName: staff.lastName,
    specialty: staff.specialty,
    isActive: staff.isActive,
    scheduleMode: staff.scheduleMode,
    schedule: toDashboardWeek(staff.schedule),
    services: staff.services.map(toDashboardRate),
    updatedAt: new Date().toISOString(),
  };
}

export async function listDashboardStaff(): Promise<DashboardStaff[]> {
  const staff = await dentalRepository.listStaff(PRIMARY_CLINIC_ID);
  return staff.map(toDashboardStaff);
}

export async function saveDashboardStaff(
  input: StaffInput,
  id = `staff_${randomUUID()}`,
): Promise<DashboardStaff> {
  const existing = await dentalRepository.getStaff(PRIMARY_CLINIC_ID, id);
  const services = await dentalRepository.listServices(PRIMARY_CLINIC_ID);
  const known = new Set(services.map((item) => item.id));

  // Расписание сохраняется всегда, даже когда сотрудник работает по часам
  // клиники: переключение режима туда и обратно не должно терять уже
  // настроенную неделю.
  const schedule: StaffAvailabilityRule[] = toDomainWeek(input.schedule).map((rule) => ({
    ...rule,
    slotMinutes:
      existing?.schedule.find((item) => item.dayOfWeek === rule.dayOfWeek)?.slotMinutes ??
      30,
  }));

  const saved = await dentalRepository.upsertStaff(PRIMARY_CLINIC_ID, {
    id,
    clinicId: PRIMARY_CLINIC_ID,
    firstName: input.firstName.trim(),
    lastName: input.lastName.trim(),
    specialty: input.specialty.trim(),
    isActive: input.isActive,
    scheduleMode: input.scheduleMode,
    schedule,
    // Услуга, удалённая из каталога, не должна воскресать у сотрудника: её
    // идентификатор пришёл бы из открытой вкладки, а строка в базе уже стёрта.
    services: input.services.filter((rate) => known.has(rate.serviceId)).map(toDomainRate),
    createdAt: existing?.createdAt ?? new Date().toISOString(),
  });

  return toDashboardStaff(saved);
}

export async function deleteDashboardStaff(id: string): Promise<boolean> {
  return dentalRepository.deleteStaff(PRIMARY_CLINIC_ID, id);
}
