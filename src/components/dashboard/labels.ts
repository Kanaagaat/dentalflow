import type {
  AgentMode,
  AgentTone,
  AppointmentSource,
  AppointmentStatus,
  ConversationStatus,
  ExceptionType,
  HandoffReason,
  Language,
  MessageDeliveryStatus,
  MessageSender,
  PatientSource,
  Weekday,
} from "@/lib/types"

export type Tone = "neutral" | "accent" | "success" | "warning" | "danger"

export const CONVERSATION_STATUS_LABEL: Record<ConversationStatus, string> = {
  new: "Новое обращение",
  agent_active: "Отвечает агент",
  needs_human: "Ждет человека",
  human_active: "Взят администратором",
  resolved: "Завершен",
  lost: "Потерян",
}

export const CONVERSATION_STATUS_TONE: Record<ConversationStatus, Tone> = {
  new: "accent",
  agent_active: "neutral",
  needs_human: "warning",
  human_active: "accent",
  resolved: "success",
  lost: "danger",
}

export const HANDOFF_REASON_LABEL: Record<HandoffReason, string> = {
  patient_request: "Пациент попросил человека",
  low_confidence: "Агент не уверен в ответе",
  emergency: "Возможна экстренная ситуация",
  unresolved_timeout: "Нет ответа больше 48 часов",
  booking_conflict: "Конфликт записи",
}

export const MESSAGE_SENDER_LABEL: Record<MessageSender, string> = {
  patient: "Пациент",
  agent: "Агент",
  staff: "Администратор",
  system: "Система",
}

export const MESSAGE_DELIVERY_LABEL: Record<MessageDeliveryStatus, string> = {
  sent: "Отправлено в WhatsApp",
  delivered: "Доставлено",
  read: "Прочитано",
  failed: "Не доставлено",
  draft: "Черновик, не отправлен",
}

export const MESSAGE_DELIVERY_TONE: Record<MessageDeliveryStatus, Tone> = {
  sent: "success",
  delivered: "success",
  read: "success",
  failed: "danger",
  draft: "warning",
}

export const APPOINTMENT_STATUS_LABEL: Record<AppointmentStatus, string> = {
  confirmed: "Подтверждена",
  pending: "Ждет подтверждения",
  cancelled: "Отменена",
  completed: "Завершена",
}

/**
 * Короткие подписи для карточки в сетке дня: колонка врача — 200 px, и
 * «Ждет подтверждения» в ней обрезается на середине слова. Полные подписи
 * остаются в шторке деталей, где места хватает.
 */
export const APPOINTMENT_STATUS_SHORT: Record<AppointmentStatus, string> = {
  confirmed: "Подтверждена",
  pending: "Ждет подтв.",
  cancelled: "Отменена",
  completed: "Завершена",
}

export const APPOINTMENT_STATUS_TONE: Record<AppointmentStatus, Tone> = {
  confirmed: "success",
  pending: "warning",
  cancelled: "neutral",
  completed: "accent",
}

export const APPOINTMENT_SOURCE_LABEL: Record<AppointmentSource, string> = {
  agent: "Агент",
  manual: "Вручную",
}

export const PATIENT_SOURCE_LABEL: Record<PatientSource, string> = {
  manual: "Добавлен вручную",
  whatsapp: "Из WhatsApp",
  simulator: "Из теста агента",
}

export const PATIENT_SOURCE_TONE: Record<PatientSource, Tone> = {
  manual: "neutral",
  whatsapp: "accent",
  simulator: "neutral",
}

export type ReminderStatus = "pending" | "sent" | "disabled" | "paused"

export const REMINDER_STATUS_LABEL: Record<ReminderStatus, string> = {
  pending: "Запланировано",
  sent: "Отправлено",
  disabled: "Отключено",
  paused: "Приостановлено: врач отсутствует",
}

export const REMINDER_STATUS_TONE: Record<ReminderStatus, Tone> = {
  pending: "accent",
  sent: "success",
  disabled: "neutral",
  paused: "warning",
}

export const EXCEPTION_TYPE_LABEL: Record<ExceptionType, string> = {
  day_off: "Выходной день",
  time_block: "Блокировка времени",
  extra_hours: "Дополнительные часы",
}

export const AGENT_MODE_LABEL: Record<AgentMode, string> = {
  draft: "Черновики",
  auto: "Автоответы",
  paused: "Пауза",
}

export const AGENT_TONE_LABEL: Record<AgentTone, string> = {
  friendly: "Дружелюбный",
  neutral: "Нейтральный",
  formal: "Официальный",
}

export const LANGUAGE_LABEL: Record<Language, string> = {
  ru: "Русский",
  kk: "Қазақша",
  ru_kk: "Русский и казахский",
  en: "English",
}

export const WEEKDAY_LABEL: Record<Weekday, string> = {
  1: "Понедельник",
  2: "Вторник",
  3: "Среда",
  4: "Четверг",
  5: "Пятница",
  6: "Суббота",
  7: "Воскресенье",
}

export const CONVERSATION_FILTERS: ReadonlyArray<{
  value: ConversationStatus | "all"
  label: string
}> = [
  // «Ждут человека» стоит первым: это единственный фильтр, который означает,
  // что кто-то сейчас ждёт ответа. Остальные — способ посмотреть историю.
  { value: "needs_human", label: "Ждут человека" },
  { value: "all", label: "Все" },
  { value: "new", label: "Новые" },
  { value: "agent_active", label: "У агента" },
  { value: "human_active", label: "У администратора" },
  { value: "resolved", label: "Завершенные" },
  { value: "lost", label: "Потерянные" },
]
