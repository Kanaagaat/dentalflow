/**
 * `ru_kk` — двуязычный режим: агент отвечает на языке пациента. Это значение по
 * умолчанию в ядре, и модель админки обязана его представлять, иначе открытие
 * страницы настроек молча переключало бы клинику на один язык.
 */
export type Language = "ru" | "en" | "kk" | "ru_kk"

export type PriceType = "fixed" | "range"

export interface ServicePrice {
  type: PriceType
  amount: number | null
  minAmount: number | null
  maxAmount: number | null
  currency: string
}

export interface ServiceReferral {
  specialistName: string
  phone: string
  message: string
}

export interface Service {
  id: string
  name: string
  description: string
  /** Внутренняя инструкция модели; пациенту дословно не показывается. */
  agentNotes?: string
  isActive: boolean
  price: ServicePrice
  durationMinutes: number
  referral: ServiceReferral | null
  updatedAt: string
}

export type ServiceInput = Omit<Service, "id" | "updatedAt">

/** ISO-8601: 1 — понедельник, 7 — воскресенье. */
export type Weekday = 1 | 2 | 3 | 4 | 5 | 6 | 7

export interface TimeRange {
  /** "09:00" */
  start: string
  /** "18:00" */
  end: string
}

export interface AvailabilityRule {
  weekday: Weekday
  isWorkingDay: boolean
  intervals: TimeRange[]
  breaks: TimeRange[]
}

export type ExceptionType = "day_off" | "time_block" | "extra_hours"

export interface AvailabilityException {
  id: string
  /** "2026-09-10" */
  date: string
  type: ExceptionType
  /** null — исключение на весь день */
  range: TimeRange | null
  reason: string
}

export type AvailabilityExceptionInput = Omit<AvailabilityException, "id">

/** Отсутствие врача и записи, которые оно оставило без врача. */
export interface StaffAbsenceView {
  id: string
  staffId: string
  staffName: string
  startDate: string
  endDate: string
  reason: string
  affected: Appointment[]
}

export interface Schedule {
  rules: AvailabilityRule[]
  exceptions: AvailabilityException[]
}

/**
 * `completed` не хранится в базе, а выводится из времени приёма: подтверждённая
 * запись, у которой время уже прошло, показывается как «Завершена». Иначе вчерашний
 * приём до конца недели висит в календаре как предстоящий, и владелец не видит
 * разницы между «пациент был» и «пациент придёт».
 */
export type PatientSource = "manual" | "whatsapp" | "simulator"

/**
 * Карточка пациента такой, какой её видит админка.
 *
 * Счётчик визитов, прошлый и будущий приём — не поля картотеки, а результат
 * связи по номеру телефона: один человек вместо трёх строк в разных таблицах.
 */
export interface Patient {
  id: string
  name: string
  /** «+7 700 123 45 67» */
  phone: string
  /** Готовая ссылка «tel:+77001234567». */
  phoneHref: string
  /** «1988-03-14» или null */
  birthDate: string | null
  /** Внутренняя заметка администратора. Пациент её не видит. */
  notes: string | null
  source: PatientSource
  createdAt: string
  appointmentsCount: number
  lastVisitAt: string | null
  nextVisitAt: string | null
  /** Диалог в WhatsApp, если этот номер уже писал. */
  conversationId: string | null
  /**
   * Карточка собрана из записей и диалогов, в картотеке её ещё нет. Первая
   * правка создаёт настоящую строку, а удалить такую карточку нельзя: она
   * вернётся, пока существует запись, из которой она собрана.
   */
  derived: boolean
}

export interface PatientInput {
  name: string
  phone: string
  birthDate: string | null
  notes: string | null
}

export type AppointmentStatus = "confirmed" | "pending" | "cancelled" | "completed"

export type AppointmentSource = "agent" | "manual"

export interface Appointment {
  id: string
  patientName: string
  patientPhone: string
  serviceId: string
  serviceName: string
  /** Идентификатор врача нужен календарю для устойчивой группировки колонок. */
  staffId?: string | null
  /** Врач, который принимает. null — сотрудники не заведены или запись старая. */
  staffName?: string | null
  start: string
  end: string
  status: AppointmentStatus
  source: AppointmentSource
  /** Внутренняя заметка администратора о записи. */
  notes?: string | null
  reminderStatus?: "pending" | "sent" | "disabled" | "paused"
  /**
   * Только в ответе на отмену: ушло ли пациенту сообщение «запись отменена,
   * хотите перенести». `sent` — ушло, иначе причина, по которой не отправлено.
   */
  patientNotice?: string
  /** Запись уже переносили; показывается отдельно от текущего статуса. */
  rescheduledAt?: string | null
}

export interface VacationPeriod {
  id: string
  startDate: string
  endDate: string
  reason: string
}

export interface ReminderSettings {
  enabled: boolean
  leadHours: 1 | 2
}

export type ConversationStatus =
  | "new"
  | "agent_active"
  | "needs_human"
  | "human_active"
  | "resolved"
  | "lost"

export type HandoffReason =
  | "patient_request"
  | "low_confidence"
  | "emergency"
  | "unresolved_timeout"
  | "booking_conflict"

export interface ConversationSummary {
  id: string
  patientName: string
  patientPhone: string
  status: ConversationStatus
  handoffReason: HandoffReason | null
  lastMessageAt: string
  lastMessagePreview: string
  /** Сколько минут диалог ждет ответа человека; null — не ждет. */
  waitingMinutes: number | null
}

export type MessageSender = "patient" | "agent" | "staff" | "system"

export type MessageDeliveryStatus = "sent" | "delivered" | "read" | "failed" | "draft"

export interface MessageDelivery {
  status: MessageDeliveryStatus
  /** Причина по-русски, если сообщение не ушло пациенту. */
  error: string | null
}

export interface Message {
  id: string
  sender: MessageSender
  text: string
  sentAt: string
  /** Только у исходящих. Пусто — отправка не отслеживалась (симулятор, демо). */
  delivery?: MessageDelivery | null
}

export interface ConversationDetail extends ConversationSummary {
  messages: Message[]
}

/**
 * Ответ на отправку из админки. Диалог возвращается целиком, чтобы экран не
 * додумывал состояние, а `delivery` отвечает на единственный важный вопрос:
 * сообщение дошло до WhatsApp или нет.
 */
export interface ConversationReplyResult {
  conversation: ConversationDetail
  delivery: MessageDelivery
}

export type AgentMode = "draft" | "auto" | "paused"

export type AgentTone = "friendly" | "neutral" | "formal"

export interface AgentSettings {
  mode: AgentMode
  tone: AgentTone
  language: Language
  greetingText: string
  emergencyText: string
  updatedAt: string
}

export type AgentSettingsInput = Omit<AgentSettings, "updatedAt">

export interface Overview {
  newConversationsCount: number
  lostConversationsCount: number
  handoffQueueCount: number
  upcomingAppointments: Appointment[]
  handoffQueue: ConversationSummary[]
  newConversations: ConversationSummary[]
}

export interface ApiError {
  error: string
}

// ─── Клиника и сотрудники ──────────────────────────────────────────────────

/**
 * Как устроены цены в клинике.
 *
 * `shared` — один прайс на всех: цена услуги не зависит от врача.
 * `per_staff` — у каждого сотрудника своя цена, а прайс из раздела «Услуги»
 * остаётся значением по умолчанию для тех, кто цену не менял.
 */
export type PricingMode = "shared" | "per_staff"

export interface ClinicProfile {
  name: string
  phone: string
  address: string
  timezone: string
  pricingMode: PricingMode
}

export type ClinicProfileInput = ClinicProfile

/**
 * Услуга сотрудника.
 *
 * Запись в списке означает «сотрудник оказывает эту услугу». `price: null` —
 * оказывает по общей цене клиники; это не то же самое, что отсутствие записи.
 */
export interface StaffServiceRate {
  serviceId: string
  price: ServicePrice | null
  /** null — длительность из общего каталога услуг. */
  durationMinutes: number | null
}

export type ScheduleMode = "clinic" | "custom"

export interface StaffMember {
  id: string
  firstName: string
  lastName: string
  /** «Терапевт», «Ортодонт», «Гигиенист» — свободный текст. */
  specialty: string
  isActive: boolean
  scheduleMode: ScheduleMode
  /** Семь дней недели. Заполняется всегда, применяется при `scheduleMode: "custom"`. */
  schedule: AvailabilityRule[]
  /** Пустой список — сотрудник оказывает все услуги клиники по её ценам. */
  services: StaffServiceRate[]
  updatedAt: string
}

export type StaffInput = Omit<StaffMember, "id" | "updatedAt">
