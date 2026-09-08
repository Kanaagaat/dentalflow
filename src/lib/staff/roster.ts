import type {
  AvailabilityRule,
  Clinic,
  DentalService,
  StaffAvailabilityRule,
  StaffMember,
  StaffServiceRate,
} from "@/lib/domain-types";

/**
 * Правила «кто что делает и почём».
 *
 * Живут отдельно от репозитория и от агента, потому что отвечают на один вопрос
 * сразу в трёх местах: в подборе слотов, в ответе агента о цене и на экране
 * настроек клиники. Разъехавшиеся копии этой логики означали бы, что пациенту
 * называют одну цену, а в админке видна другая.
 */

/** «Иван Иванов». Пустая фамилия допустима: у ассистентов её часто не вводят. */
export function staffFullName(staff: StaffMember): string {
  return [staff.firstName, staff.lastName].map((part) => part.trim()).filter(Boolean).join(" ");
}

/** «Иван Иванов, терапевт» — как агент называет врача пациенту. */
export function staffLabel(staff: StaffMember): string {
  const name = staffFullName(staff);
  const specialty = staff.specialty.trim();
  if (!name) return specialty || "Врач клиники";
  return specialty ? `${name}, ${specialty.toLocaleLowerCase("ru-RU")}` : name;
}

/**
 * Оказывает ли сотрудник услугу.
 *
 * Пустой список услуг означает «оказывает все»: клиника из одного врача не
 * должна отмечать каждую услугу вручную, а до первой отметки такой сотрудник
 * иначе исчез бы из подбора времени.
 */
export function staffProvidesService(staff: StaffMember, serviceId: string): boolean {
  if (staff.services.length === 0) return true;
  return staff.services.some((rate) => rate.serviceId === serviceId);
}

export function staffRate(
  staff: StaffMember,
  serviceId: string,
): StaffServiceRate | null {
  return staff.services.find((rate) => rate.serviceId === serviceId) ?? null;
}

/** Активные сотрудники, которые оказывают услугу. */
export function staffForService(
  staff: StaffMember[],
  serviceId: string,
): StaffMember[] {
  return staff.filter((item) => item.isActive && staffProvidesService(item, serviceId));
}

/**
 * Услуга с ценой и длительностью конкретного врача.
 *
 * При общем прайсе клиники (`pricingMode: "shared"`) переопределения сотрудника
 * не применяются, но и не стираются из базы: владелец может вернуть режим
 * «у каждого своя цена» и получить прежние цифры.
 */
export function serviceForStaff(
  service: DentalService,
  staff: StaffMember | null,
  pricingMode: Clinic["pricingMode"],
): DentalService {
  if (!staff || pricingMode !== "per_staff") return service;
  const rate = staffRate(staff, service.id);
  if (!rate) return service;

  return {
    ...service,
    priceType: rate.priceType ?? service.priceType,
    priceFrom: rate.priceType === null ? service.priceFrom : rate.priceFrom,
    priceTo: rate.priceType === null ? service.priceTo : rate.priceTo,
    durationMinutes: rate.durationMinutes ?? service.durationMinutes,
  };
}

/** Отличается ли цена врача от общей цены клиники. */
export function hasOwnPrice(
  service: DentalService,
  staff: StaffMember,
  pricingMode: Clinic["pricingMode"],
): boolean {
  if (pricingMode !== "per_staff") return false;
  const rate = staffRate(staff, service.id);
  if (!rate || rate.priceType === null) return false;
  return (
    rate.priceType !== service.priceType ||
    rate.priceFrom !== service.priceFrom ||
    rate.priceTo !== service.priceTo
  );
}

/**
 * Рабочие часы сотрудника: свои или клиники.
 *
 * Сотрудник со своим расписанием, у которого не заполнен день, в этот день не
 * принимает — «нет правила» здесь означает выходной, а не наследование часов
 * клиники. Иначе снятая галочка дня молча возвращала бы врача в работу.
 */
export function staffDayRule(
  staff: StaffMember | null,
  clinicRules: AvailabilityRule[],
  dayOfWeek: number,
): StaffAvailabilityRule | null {
  const clinicRule = clinicRules.find((rule) => rule.dayOfWeek === dayOfWeek) ?? null;
  const fromClinic = clinicRule
    ? {
        dayOfWeek: clinicRule.dayOfWeek,
        enabled: clinicRule.enabled,
        startTime: clinicRule.startTime,
        endTime: clinicRule.endTime,
        breakStart: clinicRule.breakStart,
        breakEnd: clinicRule.breakEnd,
        slotMinutes: clinicRule.slotMinutes,
      }
    : null;

  if (!staff || staff.scheduleMode !== "custom") return fromClinic;
  return staff.schedule.find((rule) => rule.dayOfWeek === dayOfWeek) ?? null;
}

export interface ServicePriceVariant {
  staffId: string;
  /** «Иван Петров, терапевт» */
  label: string;
  /** Услуга с ценой и длительностью этого врача. */
  service: DentalService;
}

/**
 * Цены услуги по врачам — когда ответ «сколько стоит» зависит от того, к кому
 * записываться.
 *
 * Пустой список означает, что цена одна: либо клиника работает по общему
 * прайсу, либо ни один врач цену не менял. Тогда и пациенту незачем слышать
 * перечисление фамилий.
 */
export function servicePriceVariants(
  service: DentalService,
  staff: StaffMember[],
  pricingMode: Clinic["pricingMode"],
): ServicePriceVariant[] {
  if (pricingMode !== "per_staff") return [];
  const providers = staffForService(staff, service.id);
  if (!providers.some((item) => hasOwnPrice(service, item, pricingMode))) return [];
  return providers.map((item) => ({
    staffId: item.id,
    label: staffLabel(item),
    service: serviceForStaff(service, item, pricingMode),
  }));
}

/**
 * Подпись слота вместе с врачом.
 *
 * Врач добавляется, только когда принимают несколько: в клинике с одним врачом
 * его фамилия в каждой строке — шум, а в клинике с двумя без неё пациент не
 * понимает, что варианты от разных людей, и выбирает вслепую.
 */
export function slotLabelWithStaff(
  label: string,
  staffName: string | undefined,
  providerCount: number,
): string {
  return staffName && providerCount > 1 ? `${label} — ${staffName}` : label;
}
