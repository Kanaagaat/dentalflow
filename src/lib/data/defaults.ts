import { PRIMARY_CLINIC_ID } from "@/lib/data/clinic";
import { getConfiguredAgentMode } from "@/lib/agent/agent-mode";
import type {
  AgentSettings,
  AvailabilityRule,
  Clinic,
} from "@/lib/domain-types";

/**
 * Состояние новой клиники.
 *
 * Здесь нет ни услуг, ни диалогов, ни записей: всё это владелец заводит сам через
 * админку, а диалоги приходят из WhatsApp. Остаются только те значения, без которых
 * продукт не может работать в принципе — рабочие часы и тексты агента. Это дефолты
 * продукта, а не демонстрационные данные.
 */

export function defaultClinic(): Clinic {
  return {
    id: PRIMARY_CLINIC_ID,
    name: "Моя клиника",
    timezone: "Asia/Almaty",
    currency: "KZT",
    phone: "",
    address: "",
    // Новая клиника начинает с общего прайса: пока сотрудников нет, цена у
    // услуги одна, и спрашивать про режим ценообразования не о чем.
    pricingMode: "shared",
  };
}

/** Пн–Пт 09:00–18:00 с перерывом на обед; суббота и воскресенье выходные. */
export function defaultAvailability(): AvailabilityRule[] {
  return [1, 2, 3, 4, 5, 6].map((day) => ({
    id: `availability_${day}`,
    clinicId: PRIMARY_CLINIC_ID,
    dayOfWeek: day,
    enabled: day !== 6,
    startTime: "09:00",
    endTime: "18:00",
    breakStart: "13:00",
    breakEnd: "14:00",
    slotMinutes: 60,
  }));
}

export function defaultAgentSettings(): AgentSettings {
  return {
    clinicId: PRIMARY_CLINIC_ID,
    // `draft` по умолчанию: новый деплой не должен начать сам отвечать пациентам,
    // пока владелец не проверил услуги и цены.
    mode: getConfiguredAgentMode() ?? "draft",
    language: "ru_kk",
    greeting:
      "Здравствуйте! Я виртуальный администратор стоматологии. Помогу узнать об услугах и подобрать время записи.",
    tone: "warm",
    emergencyText:
      "Я передаю сообщение администратору. Если состояние быстро ухудшается или есть угроза жизни, обратитесь за экстренной медицинской помощью.",
    remindersEnabled: true,
    reminderLeadHours: 2,
  };
}

/** Полный снимок данных одной клиники — форма хранения in-memory репозитория. */
/**
 * Снимок данных хранилища в памяти.
 *
 * Клиник несколько, а не одна: рядом с рабочей живёт песочница для проверки
 * агента. В Postgres это уже так — каждая строка носит `clinic_id`, — и хранилище
 * в памяти обязано вести себя так же, иначе тесты проверяют не то, что работает
 * в проде.
 */
export interface ClinicData {
  clinics: Clinic[];
  services: import("@/lib/domain-types").DentalService[];
  staff: import("@/lib/domain-types").StaffMember[];
  availability: AvailabilityRule[];
  availabilityExceptions: import("@/lib/domain-types").AvailabilityException[];
  appointments: import("@/lib/domain-types").Appointment[];
  patients: import("@/lib/domain-types").Patient[];
  conversations: import("@/lib/domain-types").Conversation[];
  agentSettings: AgentSettings[];
}

/**
 * Новая клиника: график и тексты агента есть, услуг и диалогов нет.
 * Владелец заводит услуги через админку, диалоги приходят из WhatsApp.
 */
export function emptyClinicData(): ClinicData {
  return {
    clinics: [defaultClinic()],
    services: [],
    staff: [],
    availability: defaultAvailability(),
    availabilityExceptions: [],
    appointments: [],
    patients: [],
    conversations: [],
    agentSettings: [defaultAgentSettings()],
  };
}
