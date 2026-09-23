import type {
  AgentSettings,
  Appointment,
  AvailabilityException,
  AvailabilityRule,
  BookingDraft,
  Clinic,
  Conversation,
  DashboardSummary,
  DentalService,
  Message,
  MessageDeliveryStatus,
  Patient,
  StaffMember,
} from "@/lib/domain-types";

export type NewAppointment = Omit<
  Appointment,
  "id" | "clinicId" | "createdAt" | "status" | "rescheduledAt"
>;

export interface NewPatient {
  name: string;
  phone: string;
  birthDate?: string | null;
  notes?: string | null;
}

/** Правка карточки: любое подмножество полей, но не пустое. */
export type PatientPatch = Partial<NewPatient>;

export type NewMessage = Omit<
  Message,
  "id" | "clinicId" | "conversationId" | "createdAt"
>;

/**
 * Историческое сообщение из Coexistence-синхронизации.
 *
 * В отличие от `NewMessage`, несёт собственную `createdAt` — дату из телефона,
 * а не время получения вебхука, — потому что порции синхронизации приходят с
 * задержкой до 180 дней и вперемешку с уже идущей живой перепиской.
 */
export interface NewHistoryMessage {
  role: "patient" | "staff";
  body: string;
  /** Id сообщения у Meta. Обязателен: это единственный ключ идемпотентности. */
  externalId: string;
  createdAt: string;
}

export type NewAvailabilityException = Omit<
  AvailabilityException,
  "id" | "clinicId"
>;

export interface MessageDeliveryPatch {
  status: MessageDeliveryStatus;
  error?: string | null;
}

/**
 * Контракт хранилища.
 *
 * Один интерфейс на две реализации — Postgres в проде и in-memory в тестах.
 * Он объявлен явно, чтобы забытый метод в одной из реализаций падал на
 * проверке типов, а не в проде на живом пациенте.
 *
 * Все методы асинхронные: обращение к Postgres синхронным быть не может, и
 * одинаковая сигнатура у обеих реализаций означает, что тесты проверяют ровно
 * тот же поток вызовов, что работает на сервере.
 *
 * `clinicId` первым аргументом у каждого метода — не церемония: он попадает в
 * `where` каждого запроса, и это единственное, что не даёт одной клинике
 * прочитать переписки другой.
 */
export interface DentalRepository {
  getClinic(clinicId: string): Promise<Clinic>;
  updateClinic(clinicId: string, patch: Partial<Clinic>): Promise<Clinic>;

  listServices(clinicId: string): Promise<DentalService[]>;
  updateService(
    clinicId: string,
    serviceId: string,
    patch: Partial<DentalService>,
  ): Promise<DentalService>;
  upsertService(clinicId: string, service: DentalService): Promise<DentalService>;

  /**
   * Сотрудники клиники вместе с их услугами и рабочими часами.
   *
   * Одним методом, а не тремя: расписание и услуги врача нужны везде, где нужен
   * сам врач — в админке, в подборе слотов и в ответе агента о ценах.
   */
  listStaff(clinicId: string): Promise<StaffMember[]>;
  getStaff(clinicId: string, staffId: string): Promise<StaffMember | null>;
  /** Сохраняет сотрудника целиком: услуги и расписание заменяются, а не дополняются. */
  upsertStaff(clinicId: string, staff: StaffMember): Promise<StaffMember>;
  deleteStaff(clinicId: string, staffId: string): Promise<boolean>;

  listAvailability(clinicId: string): Promise<AvailabilityRule[]>;
  updateAvailability(
    clinicId: string,
    ruleId: string,
    patch: Partial<AvailabilityRule>,
  ): Promise<AvailabilityRule>;
  upsertAvailabilityByDay(
    clinicId: string,
    rule: AvailabilityRule,
  ): Promise<AvailabilityRule>;

  listAvailabilityExceptions(clinicId: string): Promise<AvailabilityException[]>;
  addAvailabilityException(
    clinicId: string,
    input: NewAvailabilityException,
  ): Promise<AvailabilityException>;
  upsertAvailabilityException(
    clinicId: string,
    exception: AvailabilityException,
  ): Promise<AvailabilityException>;
  deleteAvailabilityException(clinicId: string, id: string): Promise<boolean>;

  listAppointments(clinicId: string): Promise<Appointment[]>;
  createAppointment(
    clinicId: string,
    input: NewAppointment,
  ): Promise<Appointment>;
  /**
   * Меняет уже созданную запись.
   *
   * Время и врач тоже в патче: перенос обязан оставаться той же записью, а не
   * парой «отменили — создали новую». Иначе у пациента меняется номер записи,
   * а в календаре клиники на каждый перенос копится отменённая строка.
   *
   * Реализация обязана отказать словом «занято», если новое время пересекается
   * с чужим приёмом того же врача.
   */
  updateAppointment(
    clinicId: string,
    appointmentId: string,
    patch: Pick<
      Partial<Appointment>,
      | "notes"
      | "status"
      | "startsAt"
      | "endsAt"
      | "staffId"
      | "reminderSentAt"
      | "rescheduledAt"
    >,
  ): Promise<Appointment>;
  markReminderSent(
    clinicId: string,
    appointmentId: string,
    sentAt: string,
  ): Promise<Appointment>;

  /**
   * Картотека пациентов, заведённая владельцем.
   *
   * Только сохранённые строки: людей, известных по записям и диалогам,
   * добавляет слой представления — хранилище о них ничего не знает.
   */
  listPatients(clinicId: string): Promise<Patient[]>;
  getPatient(clinicId: string, patientId: string): Promise<Patient | null>;
  /** Поиск по номеру в любом написании: сравнение идёт по `phoneKey`. */
  findPatientByPhone(clinicId: string, phone: string): Promise<Patient | null>;
  /**
   * Заводит карточку. Отказывает, если номер уже есть в картотеке этой клиники:
   * две карточки на один телефон означают две истории одного человека.
   */
  createPatient(
    clinicId: string,
    input: NewPatient,
    source?: Patient["source"],
  ): Promise<Patient>;
  /**
   * Правит карточку. Смена телефона переносит на новый номер и записи на приём
   * со старым: записи связаны с карточкой номером, и без переноса история
   * пациента осталась бы у старого телефона отдельным человеком. Переписка не
   * переносится — её номер задаёт WhatsApp, а не клиника.
   */
  updatePatient(
    clinicId: string,
    patientId: string,
    patch: PatientPatch,
  ): Promise<Patient>;
  deletePatient(clinicId: string, patientId: string): Promise<boolean>;

  listConversations(clinicId: string): Promise<Conversation[]>;
  getConversation(
    clinicId: string,
    conversationId: string,
  ): Promise<Conversation | undefined>;
  ensureConversation(
    clinicId: string,
    conversationId: string,
    patientName: string,
    phoneMasked: string,
  ): Promise<Conversation>;
  /**
   * Передаёт диалог человеку: статус `waiting_human` и причина. Диалог в
   * `human_active` статус не меняет — его уже ведёт сотрудник, — обновляется
   * только причина.
   */
  markHandoff(
    clinicId: string,
    conversationId: string,
    reason: string,
  ): Promise<void>;
  takeConversation(
    clinicId: string,
    conversationId: string,
  ): Promise<Conversation>;
  releaseConversation(
    clinicId: string,
    conversationId: string,
  ): Promise<Conversation>;
  /**
   * Предохранитель на случай, если администратор забыл вернуть диалог агенту.
   *
   * Зовётся раз в сутки из крона, а не по клинике: разом возвращает агенту все
   * диалоги всех клиник, зависшие в `human_active` (взял и не отпустил) или
   * `waiting_human` (агент передал, а забрать так и не забрали) — независимо от
   * того, сколько времени они так провисели. Без этого один забытый перехват
   * молча выключает агента пациенту навсегда.
   */
  releaseStaleHandoffs(): Promise<{ clinicId: string; conversationId: string }[]>;
  updateConversationIntent(
    clinicId: string,
    conversationId: string,
    intent: string,
  ): Promise<void>;

  addMessage(
    clinicId: string,
    conversationId: string,
    message: NewMessage,
  ): Promise<Message>;
  /**
   * Сохраняет сообщение из Coexistence-синхронизации истории.
   *
   * Отличия от `addMessage` — не косметика, а суть переноса истории:
   * дата сообщения берётся из `message.createdAt` (телефон), а не выставляется
   * сейчас; счётчик непрочитанных не растёт (это не новое обращение); повтор
   * той же порции синхронизации по `externalId` не создаёт дубликат и
   * возвращает `inserted: false`.
   */
  addHistoryMessage(
    clinicId: string,
    conversationId: string,
    message: NewHistoryMessage,
  ): Promise<{ inserted: boolean }>;
  getMessage(
    clinicId: string,
    conversationId: string,
    messageId: string,
  ): Promise<Message | null>;
  findReplyMessage(clinicId: string, externalId: string): Promise<Message | null>;
  setMessageDelivery(
    clinicId: string,
    conversationId: string,
    messageId: string,
    delivery: MessageDeliveryPatch,
  ): Promise<Message | null>;
  hasExternalMessage(clinicId: string, externalId: string): Promise<boolean>;
  hasDeliveredExternalReply(
    clinicId: string,
    externalId: string,
  ): Promise<boolean>;
  markExternalReplyDelivered(
    clinicId: string,
    externalId: string,
    deliveredAt?: string,
  ): Promise<boolean>;

  setBookingDraft(
    clinicId: string,
    conversationId: string,
    draft: Omit<BookingDraft, "updatedAt">,
  ): Promise<BookingDraft>;
  clearBookingDraft(clinicId: string, conversationId: string): Promise<void>;

  getAgentSettings(clinicId: string): Promise<AgentSettings>;
  updateAgentSettings(
    clinicId: string,
    patch: Partial<AgentSettings>,
  ): Promise<AgentSettings>;

  getDashboard(clinicId: string): Promise<DashboardSummary>;

  /**
   * Готовит клинику-песочницу для проверки агента.
   *
   * Клиника и настройки обновляются, справочные данные (услуги, расписание,
   * исключения) стираются — вызывающий код перезаписывает их копией из рабочей
   * клиники, поэтому проверка всегда идёт по текущим ценам.
   *
   * `clearActivity` стирает ещё и переписку с записями на приём. Открытие
   * страницы этого не делает: иначе вторая вкладка или перезагрузка посреди
   * разговора удаляли бы диалог прямо под запросом, который в этот момент
   * обрабатывается.
   *
   * Строка клиники не удаляется и не создаётся заново, а обновляется на месте:
   * два одновременных вызова иначе сталкиваются на первичном ключе.
   *
   * Обе реализации обязаны отказать для любого идентификатора, кроме
   * `agentSandboxClinicId(clinic.id)` — иначе опечатка стирает другую клинику.
   */
  resetSandbox(
    clinicId: string,
    clinic: Clinic,
    settings: AgentSettings,
    options: { clearActivity: boolean },
  ): Promise<void>;
}
