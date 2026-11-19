/**
 * Core multi-tenant contract used by the booking engine, WhatsApp adapter and
 * the production-shaped admin prototype. The dashboard prototype maintained in
 * `src/app/dashboard` has its own view-model types in `src/lib/types.ts`.
 */

export interface Clinic {
  id: string;
  name: string;
  timezone: string;
  currency: "KZT";
  phone: string;
  address: string;
  /**
   * Общий прайс клиники или свой у каждого сотрудника.
   *
   * `shared` — цена услуги одна для всех врачей, переопределения сотрудников
   * игнорируются (но не стираются: владелец может вернуть режим обратно).
   * `per_staff` — цена берётся у врача, а прайс клиники остаётся значением по
   * умолчанию для тех, у кого своей цены нет.
   */
  pricingMode: PricingMode;
}

export type PricingMode = "shared" | "per_staff";

/**
 * Цена и длительность услуги у конкретного сотрудника.
 *
 * Наличие записи означает «сотрудник оказывает эту услугу». `priceType === null`
 * — оказывает по общей цене клиники: это не то же самое, что отсутствие записи,
 * иначе нельзя было бы отличить «делает по прайсу клиники» от «не делает».
 */
export interface StaffServiceRate {
  serviceId: string;
  priceType: DentalService["priceType"] | null;
  priceFrom: number | null;
  priceTo: number | null;
  /** null — длительность из каталога клиники. */
  durationMinutes: number | null;
}

/** Рабочий день сотрудника. Ключ — пара «сотрудник + день недели». */
export interface StaffAvailabilityRule {
  /** JavaScript weekday: 0 is Sunday, 6 is Saturday. */
  dayOfWeek: number;
  enabled: boolean;
  startTime: string;
  endTime: string;
  breakStart: string | null;
  breakEnd: string | null;
  slotMinutes: number;
}

/**
 * Сотрудник клиники: врач со своим расписанием, услугами и ценами.
 *
 * Расписание и услуги лежат внутри объекта, а не отдаются отдельными методами:
 * их читают вместе — и админка, и подбор слотов, — а сотрудников в клинике
 * десятки, не тысячи.
 */
export interface StaffMember {
  id: string;
  clinicId: string;
  firstName: string;
  lastName: string;
  /** Специальность: «Терапевт», «Ортодонт», «Гигиенист». */
  specialty: string;
  isActive: boolean;
  /** `clinic` — работает по часам клиники, `custom` — по своим. */
  scheduleMode: "clinic" | "custom";
  /** Имеет значение только при `scheduleMode === "custom"`. */
  schedule: StaffAvailabilityRule[];
  /** Пустой список — сотрудник оказывает все услуги клиники по её ценам. */
  services: StaffServiceRate[];
  createdAt: string;
}

export interface ServiceReferral {
  serviceName: string;
  specialistName: string;
  phone: string;
  note: string;
}

export interface DentalService {
  id: string;
  clinicId: string;
  name: string;
  aliases: string[];
  description: string;
  /** Internal guidance for the agent. Never shown verbatim to a patient. */
  agentNotes?: string;
  priceType: "fixed" | "range" | "after_exam";
  priceFrom: number | null;
  priceTo: number | null;
  durationMinutes: number;
  isActive: boolean;
  referral: ServiceReferral | null;
}

export interface AvailabilityRule {
  id: string;
  clinicId: string;
  /** JavaScript weekday: 0 is Sunday, 6 is Saturday. */
  dayOfWeek: number;
  enabled: boolean;
  startTime: string;
  endTime: string;
  breakStart: string | null;
  breakEnd: string | null;
  slotMinutes: number;
}

export interface AvailabilityException {
  id: string;
  clinicId: string;
  /**
   * `staff_absence` — отсутствие одного врача: закрывает слоты только его,
   * остальные врачи принимают как обычно. Остальные типы относятся ко всей клинике.
   */
  type: "vacation" | "day_off" | "time_block" | "extra_hours" | "staff_absence";
  /** Только для `staff_absence`: чьё отсутствие. Для остальных типов null. */
  staffId?: string | null;
  startDate: string;
  endDate: string;
  startTime?: string | null;
  endTime?: string | null;
  reason: string;
}

export type PatientSource = "manual" | "whatsapp" | "simulator";

/**
 * Карточка пациента в картотеке клиники.
 *
 * Картотека — не копия записей на приём, а справочник людей. Связь между ними
 * одна — номер телефона, приведённый к сравнимому виду: владелец вводит
 * «8 700 …», WhatsApp присылает «7700…», и это должен быть один человек, а не
 * три карточки.
 *
 * Поэтому список пациентов собирается объединением: строки, заведённые
 * владельцем вручную, плюс люди, известные только по записям и диалогам. Второе
 * не хранится — иначе картотека расходилась бы с расписанием при каждой отмене.
 */
export interface Patient {
  id: string;
  clinicId: string;
  name: string;
  /** Как его показывать: «+7 700 123 45 67». */
  phone: string;
  /** Только цифры, казахская «8» приведена к «7». Ключ связи с записями. */
  phoneKey: string;
  /** «1988-03-14» либо null. */
  birthDate: string | null;
  /** Внутренняя заметка администратора. Пациент её не видит. */
  notes: string | null;
  source: PatientSource;
  createdAt: string;
  updatedAt: string;
}

export interface Appointment {
  id: string;
  clinicId: string;
  patientName: string;
  patientPhone: string;
  serviceId: string;
  startsAt: string;
  endsAt: string;
  status: "confirmed" | "pending" | "cancelled";
  source: "whatsapp" | "admin" | "simulator";
  /** Врач, который принимает. null — сотрудники в клинике не заведены. */
  staffId?: string | null;
  notes?: string | null;
  reminderSentAt?: string | null;
  /** Когда запись в последний раз переносили. null — исходное время не менялось. */
  rescheduledAt?: string | null;
  createdAt: string;
}

/**
 * Что случилось с исходящим сообщением. Молчание номера почти всегда одно из
 * двух: Meta отклонила отправку или агент работает в режиме черновиков — и то,
 * и другое должно быть видно прямо в диалоге, а не только в логах.
 */
export type MessageDeliveryStatus =
  | "sent"
  | "delivered"
  | "read"
  | "failed"
  | "draft";

export interface Message {
  id: string;
  clinicId: string;
  conversationId: string;
  role: "patient" | "agent" | "staff";
  body: string;
  /** Напоминание видно в диалоге, но не считается ответом агента в тарифе. */
  kind?: "conversation_reply" | "reminder";
  createdAt: string;
  externalId?: string;
  /** Provider message ID this agent reply was generated for. */
  replyToExternalId?: string;
  replyDeliveredAt?: string;
  /** Только для исходящих. У симулятора и демо-данных не заполняется. */
  deliveryStatus?: MessageDeliveryStatus;
  /** Причина по-русски, если сообщение не ушло. */
  deliveryError?: string | null;
}

export interface BookingDraft {
  serviceId: string;
  offeredSlots: AvailableSlot[];
  selectedStartsAt: string | null;
  /**
   * Заполнено — пациент выбирает не новое время, а новое время для уже
   * существующей записи. Подтверждение в этом случае переносит её, а не создаёт
   * вторую: без этого поля «да» после списка слотов оставляло бы пациента с
   * двумя приёмами вместо одного перенесённого.
   */
  rescheduleAppointmentId?: string | null;
  updatedAt: string;
}

export interface Conversation {
  id: string;
  clinicId: string;
  patientName: string;
  phoneMasked: string;
  status: "agent_active" | "waiting_human" | "human_active" | "resolved";
  intent: string;
  unreadCount: number;
  lastMessageAt: string;
  handoffReason: string | null;
  messages: Message[];
  /** Server-side state for the choose slot -> confirm -> create flow. */
  bookingDraft?: BookingDraft | null;
}

export interface AgentSettings {
  clinicId: string;
  mode: "draft" | "automatic" | "paused";
  language: "ru" | "kk" | "ru_kk" | "en";
  greeting: string;
  tone: "warm" | "neutral" | "formal";
  emergencyText: string;
  remindersEnabled: boolean;
  reminderLeadHours: 1 | 2;
}

export interface AvailableSlot {
  startsAt: string;
  endsAt: string;
  label: string;
  /** Кто принимает в это время. null — клиника без заведённых сотрудников. */
  staffId?: string | null;
  /** «Иванов Иван, терапевт» — для подтверждения записи в переписке. */
  staffName?: string;
}

export interface AgentReply {
  text: string;
  mode: "ai" | "safe_fallback";
  intent: string;
  handoff: boolean;
  /**
   * Агент намеренно молчит: диалог ведёт человек. Такой ответ не сохраняется в
   * переписке и не уходит пациенту — иначе агент говорил бы поверх
   * администратора, который прямо сейчас отвечает сам.
   */
  silent?: boolean;
  /** Почему агент промолчал — для экрана «Проверка агента». */
  silentReason?: string;
  slots?: AvailableSlot[];
  /** A provider retry that was already processed by this repository instance. */
  duplicate?: boolean;
}

export interface DashboardSummary {
  clinic: Clinic;
  metrics: {
    newConversations: number;
    lostConversations: number;
    upcomingAppointments: number;
    waitingHuman: number;
    automationRate: number;
  };
  services: DentalService[];
  staff: StaffMember[];
  availability: AvailabilityRule[];
  appointments: Appointment[];
  conversations: Conversation[];
  agentSettings: AgentSettings;
}
