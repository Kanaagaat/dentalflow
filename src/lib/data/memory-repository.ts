import { randomUUID } from "node:crypto";
import { emptyClinicData, type ClinicData } from "@/lib/data/defaults";
import { formatPhone, isDialablePhone, phoneKey } from "@/lib/data/phone";
import { assertBirthDate } from "@/lib/data/birth-date";
import { PRIMARY_CLINIC_ID, agentSandboxClinicId } from "@/lib/data/clinic";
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
  Patient,
  StaffMember,
} from "@/lib/domain-types";
import type {
  DentalRepository,
  MessageDeliveryPatch,
  NewAppointment,
  NewAvailabilityException,
  NewHistoryMessage,
  NewMessage,
  NewPatient,
  PatientPatch,
} from "@/lib/data/repository-contract";

declare global {
  var dentalFlowStore: ClinicData | undefined;
}

function state(): ClinicData {
  globalThis.dentalFlowStore ??= emptyClinicData();
  return globalThis.dentalFlowStore;
}

/**
 * Копия диалога вместе с сообщениями и черновиком брони.
 *
 * Наружу отдаются именно копии, а не внутренние объекты. Postgres иначе не может
 * — там каждое чтение и так создаёт новые объекты, — и хранилище в памяти обязано
 * вести себя так же. Пока оно отдавало живые ссылки, вызывающий код мог случайно
 * полагаться на то, что взятый ранее снимок сам обновляется после записи. На
 * памяти это работало, на Postgres — нет, и агент отвечал на предыдущую реплику
 * пациента вместо текущей.
 */
function cloneConversation(conversation: Conversation): Conversation {
  return {
    ...conversation,
    messages: conversation.messages.map((message) => ({ ...message })),
    bookingDraft: conversation.bookingDraft
      ? {
          ...conversation.bookingDraft,
          offeredSlots: conversation.bookingDraft.offeredSlots.map((slot) => ({
            ...slot,
          })),
        }
      : conversation.bookingDraft,
  };
}

function cloneStaff(staff: StaffMember): StaffMember {
  return {
    ...staff,
    schedule: staff.schedule.map((rule) => ({ ...rule })),
    services: staff.services.map((rate) => ({ ...rate })),
  };
}

/**
 * Стирание данных допустимо только для песочницы.
 *
 * Проверка стоит в обеих реализациях, а не в вызывающем коде: сюда приходит
 * идентификатор из запроса, и опечатка в нём иначе унесла бы рабочую клинику.
 */
export function assertSandbox(clinicId: string, sourceClinicId = PRIMARY_CLINIC_ID): void {
  if (clinicId !== agentSandboxClinicId(sourceClinicId)) {
    throw new Error("Очистка разрешена только для клиники-песочницы");
  }
}

/**
 * Подменяет содержимое хранилища. Нужен тестам, чтобы каждый сценарий стартовал
 * с известного набора услуг и записей; в проде не вызывается.
 */
export function resetMemoryStore(data: ClinicData = emptyClinicData()): ClinicData {
  globalThis.dentalFlowStore = data;
  return data;
}

/**
 * Хранилище в памяти процесса.
 *
 * Используется, когда `DATABASE_URL` не задан: в тестах и при локальной разработке
 * без базы. В проде эта реализация не должна выбираться никогда — данные в ней
 * живут до первого перезапуска, а serverless-инстансы не делят их между собой.
 */
export class MemoryDentalRepository implements DentalRepository {
  async getClinic(clinicId: string): Promise<Clinic> {
    const clinic = state().clinics.find((item) => item.id === clinicId);
    if (!clinic) throw new Error("Клиника не найдена");
    return clinic;
  }

  async updateClinic(clinicId: string, patch: Partial<Clinic>): Promise<Clinic> {
    const clinic = await this.getClinic(clinicId);
    Object.assign(clinic, patch, { id: clinic.id });
    return clinic;
  }

  async listServices(clinicId: string): Promise<DentalService[]> {
    return state().services.filter((item) => item.clinicId === clinicId);
  }

  async updateService(
    clinicId: string,
    serviceId: string,
    patch: Partial<DentalService>,
  ): Promise<DentalService> {
    const item = state().services.find(
      (service) => service.id === serviceId && service.clinicId === clinicId,
    );
    if (!item) throw new Error("Услуга не найдена");
    Object.assign(item, patch, { id: item.id, clinicId: item.clinicId });
    return item;
  }

  async upsertService(
    clinicId: string,
    service: DentalService,
  ): Promise<DentalService> {
    const existing = state().services.find(
      (item) => item.id === service.id && item.clinicId === clinicId,
    );
    if (existing) {
      Object.assign(existing, service, { id: existing.id, clinicId });
      return existing;
    }
    const created = { ...service, clinicId };
    state().services.push(created);
    return created;
  }

  async listStaff(clinicId: string): Promise<StaffMember[]> {
    return state()
      .staff.filter((item) => item.clinicId === clinicId)
      .toSorted(
        (left, right) =>
          left.lastName.localeCompare(right.lastName, "ru") ||
          left.firstName.localeCompare(right.firstName, "ru"),
      )
      .map(cloneStaff);
  }

  async getStaff(clinicId: string, staffId: string): Promise<StaffMember | null> {
    const staff = state().staff.find(
      (item) => item.clinicId === clinicId && item.id === staffId,
    );
    return staff ? cloneStaff(staff) : null;
  }

  async upsertStaff(clinicId: string, staff: StaffMember): Promise<StaffMember> {
    const next = cloneStaff({ ...staff, clinicId });
    const index = state().staff.findIndex(
      (item) => item.clinicId === clinicId && item.id === staff.id,
    );
    if (index === -1) {
      state().staff.push(next);
    } else {
      // Услуги и расписание заменяются целиком: контракт обещает сохранение
      // сотрудника, а не слияние с тем, что лежало раньше.
      state().staff[index] = { ...next, createdAt: state().staff[index].createdAt };
    }
    return cloneStaff(next);
  }

  async deleteStaff(clinicId: string, staffId: string): Promise<boolean> {
    const before = state().staff.length;
    state().staff = state().staff.filter(
      (item) => !(item.clinicId === clinicId && item.id === staffId),
    );
    // Записи на приём остаются: удалять чужую запись из календаря вместе с
    // сотрудником нельзя, пациент о ней уже знает. В Postgres то же делает
    // `on delete set null`.
    for (const appointment of state().appointments) {
      if (appointment.clinicId === clinicId && appointment.staffId === staffId) {
        appointment.staffId = null;
      }
    }
    return state().staff.length !== before;
  }

  async listAvailability(clinicId: string): Promise<AvailabilityRule[]> {
    return state().availability.filter((item) => item.clinicId === clinicId);
  }

  async updateAvailability(
    clinicId: string,
    ruleId: string,
    patch: Partial<AvailabilityRule>,
  ): Promise<AvailabilityRule> {
    const item = state().availability.find(
      (rule) => rule.id === ruleId && rule.clinicId === clinicId,
    );
    if (!item) throw new Error("Интервал не найден");
    Object.assign(item, patch, { id: item.id, clinicId: item.clinicId });
    return item;
  }

  async upsertAvailabilityByDay(
    clinicId: string,
    rule: AvailabilityRule,
  ): Promise<AvailabilityRule> {
    const existing = state().availability.find(
      (item) => item.clinicId === clinicId && item.dayOfWeek === rule.dayOfWeek,
    );
    if (existing) {
      Object.assign(existing, rule, { id: existing.id, clinicId });
      return existing;
    }
    const created = { ...rule, clinicId };
    state().availability.push(created);
    return created;
  }

  async listAvailabilityExceptions(
    clinicId: string,
  ): Promise<AvailabilityException[]> {
    return state()
      .availabilityExceptions.filter((item) => item.clinicId === clinicId)
      .toSorted((left, right) => left.startDate.localeCompare(right.startDate));
  }

  async addAvailabilityException(
    clinicId: string,
    input: NewAvailabilityException,
  ): Promise<AvailabilityException> {
    if (input.startDate > input.endDate) {
      throw new Error("Дата начала должна быть раньше даты окончания");
    }
    const created: AvailabilityException = { ...input, id: randomUUID(), clinicId };
    state().availabilityExceptions.push(created);
    return created;
  }

  async upsertAvailabilityException(
    clinicId: string,
    exception: AvailabilityException,
  ): Promise<AvailabilityException> {
    const existing = state().availabilityExceptions.find(
      (item) => item.clinicId === clinicId && item.id === exception.id,
    );
    if (existing) {
      Object.assign(existing, exception, { id: existing.id, clinicId });
      return existing;
    }
    const created = { ...exception, clinicId };
    state().availabilityExceptions.push(created);
    return created;
  }

  async deleteAvailabilityException(clinicId: string, id: string): Promise<boolean> {
    const before = state().availabilityExceptions.length;
    state().availabilityExceptions = state().availabilityExceptions.filter(
      (item) => !(item.clinicId === clinicId && item.id === id),
    );
    return state().availabilityExceptions.length !== before;
  }

  async listAppointments(clinicId: string): Promise<Appointment[]> {
    return state().appointments.filter((item) => item.clinicId === clinicId);
  }

  async updateAppointment(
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
  ): Promise<Appointment> {
    const appointment = state().appointments.find(
      (item) => item.clinicId === clinicId && item.id === appointmentId,
    );
    if (!appointment) throw new Error("Запись не найдена");

    const next = { ...appointment, ...patch };
    // Перенос проверяется тем же правилом, что и создание, — иначе поведение
    // разошлось бы с исключающим ограничением Postgres.
    const movesInTime =
      next.status !== "cancelled" &&
      (next.startsAt !== appointment.startsAt ||
        next.endsAt !== appointment.endsAt ||
        (next.staffId ?? null) !== (appointment.staffId ?? null) ||
        next.status !== appointment.status);
    if (movesInTime && this.hasOverlap(clinicId, next, appointmentId)) {
      throw new Error("Это время уже занято");
    }

    Object.assign(appointment, patch, { id: appointment.id, clinicId });
    return appointment;
  }

  /** Пересечение с чужим неотменённым приёмом того же врача. */
  private hasOverlap(
    clinicId: string,
    candidate: Pick<Appointment, "startsAt" | "endsAt" | "staffId">,
    ignoreId?: string,
  ): boolean {
    const startsAt = new Date(candidate.startsAt).getTime();
    const endsAt = new Date(candidate.endsAt).getTime();
    const staffId = candidate.staffId ?? null;
    return state().appointments.some((item) => {
      if (item.clinicId !== clinicId || item.id === ignoreId) return false;
      if (item.status === "cancelled") return false;
      if ((item.staffId ?? null) !== staffId) return false;
      return (
        startsAt < new Date(item.endsAt).getTime() &&
        endsAt > new Date(item.startsAt).getTime()
      );
    });
  }

  async createAppointment(
    clinicId: string,
    input: NewAppointment,
  ): Promise<Appointment> {
    // Пересечение считается в пределах одного врача — так же, как исключающее
    // ограничение в Postgres. Пока сотрудников нет, staffId пустой у всех
    // записей, и правило совпадает с прежним «одна запись на время».
    const staffId = input.staffId ?? null;
    if (this.hasOverlap(clinicId, { ...input, staffId })) {
      throw new Error("Это время уже занято");
    }

    const appointment: Appointment = {
      ...input,
      id: randomUUID(),
      clinicId,
      staffId,
      status: "confirmed",
      reminderSentAt: input.reminderSentAt ?? null,
      rescheduledAt: null,
      createdAt: new Date().toISOString(),
    };
    state().appointments.push(appointment);
    return appointment;
  }

  /**
   * Живой объект диалога — только для методов, которые его меняют.
   *
   * Наружу диалоги отдаются копиями (см. `getConversation`), поэтому изменять
   * их можно исключительно через эту точку.
   */
  private live(clinicId: string, conversationId: string): Conversation | undefined {
    return state().conversations.find(
      (item) => item.id === conversationId && item.clinicId === clinicId,
    );
  }

  async listPatients(clinicId: string): Promise<Patient[]> {
    return state()
      .patients.filter((item) => item.clinicId === clinicId)
      .map((item) => ({ ...item }));
  }

  async getPatient(clinicId: string, patientId: string): Promise<Patient | null> {
    const found = state().patients.find(
      (item) => item.id === patientId && item.clinicId === clinicId,
    );
    return found ? { ...found } : null;
  }

  async findPatientByPhone(clinicId: string, phone: string): Promise<Patient | null> {
    const key = phoneKey(phone);
    if (!key) return null;
    const found = state().patients.find(
      (item) => item.clinicId === clinicId && item.phoneKey === key,
    );
    return found ? { ...found } : null;
  }

  async createPatient(
    clinicId: string,
    input: NewPatient,
    source: Patient["source"] = "manual",
  ): Promise<Patient> {
    if (!isDialablePhone(input.phone)) {
      throw new Error("Номер телефона выглядит неполным");
    }
    if (input.birthDate) assertBirthDate(input.birthDate);
    if (await this.findPatientByPhone(clinicId, input.phone)) {
      throw new Error("Пациент с таким номером уже есть");
    }
    const now = new Date().toISOString();
    const patient: Patient = {
      id: randomUUID(),
      clinicId,
      name: input.name.trim(),
      phone: formatPhone(input.phone),
      phoneKey: phoneKey(input.phone),
      birthDate: input.birthDate ?? null,
      notes: input.notes ?? null,
      source,
      createdAt: now,
      updatedAt: now,
    };
    state().patients.push(patient);
    return { ...patient };
  }

  async updatePatient(
    clinicId: string,
    patientId: string,
    patch: PatientPatch,
  ): Promise<Patient> {
    const patient = state().patients.find(
      (item) => item.id === patientId && item.clinicId === clinicId,
    );
    if (!patient) throw new Error("Пациент не найден");

    // Все проверки — до первого изменения: отказ не должен оставлять карточку
    // наполовину сохранённой.
    const name = patch.name?.trim();
    if (patch.name !== undefined && !name) throw new Error("Имя не может быть пустым");
    if (patch.birthDate) assertBirthDate(patch.birthDate);
    if (patch.phone !== undefined) {
      if (!isDialablePhone(patch.phone)) {
        throw new Error("Номер телефона выглядит неполным");
      }
      const duplicate = await this.findPatientByPhone(clinicId, patch.phone);
      if (duplicate && duplicate.id !== patient.id) {
        throw new Error("Пациент с таким номером уже есть");
      }
    }

    if (name) patient.name = name;
    if (patch.phone !== undefined) {
      const key = phoneKey(patch.phone);
      const phone = formatPhone(patch.phone);
      // Записи связаны с карточкой номером. Исправленный номер без переноса
      // записей оставил бы историю у старого — и в списке появился бы второй
      // человек со старым телефоном и всеми приёмами.
      if (key !== patient.phoneKey) {
        for (const appointment of state().appointments) {
          if (
            appointment.clinicId === clinicId &&
            phoneKey(appointment.patientPhone) === patient.phoneKey
          ) {
            appointment.patientPhone = phone;
          }
        }
      }
      patient.phone = phone;
      patient.phoneKey = key;
    }
    if (patch.birthDate !== undefined) patient.birthDate = patch.birthDate || null;
    if (patch.notes !== undefined) patient.notes = patch.notes || null;
    patient.updatedAt = new Date().toISOString();
    return { ...patient };
  }

  async deletePatient(clinicId: string, patientId: string): Promise<boolean> {
    const store = state();
    const before = store.patients.length;
    store.patients = store.patients.filter(
      (item) => !(item.id === patientId && item.clinicId === clinicId),
    );
    return store.patients.length < before;
  }

  async listConversations(clinicId: string): Promise<Conversation[]> {
    return state()
      .conversations.filter((item) => item.clinicId === clinicId)
      .toSorted((a, b) => b.lastMessageAt.localeCompare(a.lastMessageAt))
      .map(cloneConversation);
  }

  async getConversation(
    clinicId: string,
    conversationId: string,
  ): Promise<Conversation | undefined> {
    const conversation = this.live(clinicId, conversationId);
    return conversation ? cloneConversation(conversation) : undefined;
  }

  async ensureConversation(
    clinicId: string,
    conversationId: string,
    patientName: string,
    phoneMasked: string,
  ): Promise<Conversation> {
    const existing = await this.getConversation(clinicId, conversationId);
    if (existing) return existing;
    const conversation: Conversation = {
      id: conversationId,
      clinicId,
      patientName,
      phoneMasked,
      status: "agent_active",
      intent: "Новый запрос",
      unreadCount: 0,
      lastMessageAt: new Date().toISOString(),
      handoffReason: null,
      messages: [],
      bookingDraft: null,
    };
    state().conversations.push(conversation);
    return cloneConversation(conversation);
  }

  async addMessage(
    clinicId: string,
    conversationId: string,
    message: NewMessage,
  ): Promise<Message> {
    const conversation = this.live(clinicId, conversationId);
    if (!conversation) throw new Error("Диалог не найден");
    const created: Message = {
      ...message,
      id: randomUUID(),
      clinicId,
      conversationId,
      createdAt: new Date().toISOString(),
    };
    conversation.messages.push(created);
    conversation.lastMessageAt = created.createdAt;
    if (message.role === "patient") conversation.unreadCount += 1;
    return { ...created };
  }

  async addHistoryMessage(
    clinicId: string,
    conversationId: string,
    message: NewHistoryMessage,
  ): Promise<{ inserted: boolean }> {
    const conversation = this.live(clinicId, conversationId);
    if (!conversation) throw new Error("Диалог не найден");
    if (await this.hasExternalMessage(clinicId, message.externalId)) {
      return { inserted: false };
    }
    const created: Message = {
      id: randomUUID(),
      clinicId,
      conversationId,
      role: message.role,
      body: message.body,
      externalId: message.externalId,
      createdAt: message.createdAt,
    };
    // Порции синхронизации могут прийти не по порядку: вставляем на своё
    // место по дате, а не в конец, — иначе переписка read-путём (Postgres
    // всегда пересортировывает по created_at) и памятью расходились бы.
    const insertAt = conversation.messages.findIndex(
      (item) => item.createdAt > created.createdAt,
    );
    if (insertAt === -1) conversation.messages.push(created);
    else conversation.messages.splice(insertAt, 0, created);
    if (created.createdAt > conversation.lastMessageAt) {
      conversation.lastMessageAt = created.createdAt;
    }
    return { inserted: true };
  }

  async getMessage(
    clinicId: string,
    conversationId: string,
    messageId: string,
  ): Promise<Message | null> {
    const message = this.live(clinicId, conversationId)?.messages.find(
      (item) => item.id === messageId,
    );
    return message ? { ...message } : null;
  }

  /** Ответ агента на конкретное входящее сообщение Meta. */
  async findReplyMessage(
    clinicId: string,
    externalId: string,
  ): Promise<Message | null> {
    for (const conversation of state().conversations) {
      if (conversation.clinicId !== clinicId) continue;
      const message = conversation.messages.findLast(
        (item) => item.role === "agent" && item.replyToExternalId === externalId,
      );
      if (message) return { ...message };
    }
    return null;
  }

  /**
   * Результат отправки живёт рядом с сообщением. Иначе «не доставлено» видно
   * только в логах сервера, а владелец видит молчащий номер и ничего больше.
   */
  async setMessageDelivery(
    clinicId: string,
    conversationId: string,
    messageId: string,
    delivery: MessageDeliveryPatch,
  ): Promise<Message | null> {
    const message = this.live(clinicId, conversationId)?.messages.find(
      (item) => item.id === messageId,
    );
    if (!message) return null;
    message.deliveryStatus = delivery.status;
    message.deliveryError = delivery.error ?? null;
    return { ...message };
  }

  async hasExternalMessage(clinicId: string, externalId: string): Promise<boolean> {
    return state().conversations.some(
      (conversation) =>
        conversation.clinicId === clinicId &&
        conversation.messages.some((message) => message.externalId === externalId),
    );
  }

  async hasDeliveredExternalReply(
    clinicId: string,
    externalId: string,
  ): Promise<boolean> {
    return state().conversations.some(
      (conversation) =>
        conversation.clinicId === clinicId &&
        conversation.messages.some(
          (message) =>
            message.externalId === externalId && Boolean(message.replyDeliveredAt),
        ),
    );
  }

  async markExternalReplyDelivered(
    clinicId: string,
    externalId: string,
    deliveredAt = new Date().toISOString(),
  ): Promise<boolean> {
    for (const conversation of state().conversations) {
      if (conversation.clinicId !== clinicId) continue;
      const message = conversation.messages.find(
        (item) => item.externalId === externalId,
      );
      if (!message) continue;
      message.replyDeliveredAt = deliveredAt;
      return true;
    }
    return false;
  }

  async markHandoff(clinicId: string, conversationId: string, reason: string) {
    const conversation = this.live(clinicId, conversationId);
    if (!conversation) throw new Error("Диалог не найден");
    // Как и в Postgres: диалог у сотрудника остаётся у сотрудника.
    if (conversation.status !== "human_active") conversation.status = "waiting_human";
    conversation.handoffReason = reason;
  }

  async takeConversation(clinicId: string, conversationId: string) {
    const conversation = this.live(clinicId, conversationId);
    if (!conversation) throw new Error("Диалог не найден");
    conversation.status = "human_active";
    conversation.unreadCount = 0;
    return cloneConversation(conversation);
  }

  async releaseConversation(clinicId: string, conversationId: string) {
    const conversation = this.live(clinicId, conversationId);
    if (!conversation) throw new Error("Диалог не найден");
    conversation.status = "agent_active";
    conversation.handoffReason = null;
    return cloneConversation(conversation);
  }

  async releaseStaleHandoffs(): Promise<{ clinicId: string; conversationId: string }[]> {
    const released: { clinicId: string; conversationId: string }[] = [];
    for (const conversation of state().conversations) {
      if (conversation.status !== "human_active" && conversation.status !== "waiting_human") {
        continue;
      }
      conversation.status = "agent_active";
      conversation.handoffReason = null;
      released.push({ clinicId: conversation.clinicId, conversationId: conversation.id });
    }
    return released;
  }

  async updateConversationIntent(
    clinicId: string,
    conversationId: string,
    intent: string,
  ) {
    const conversation = this.live(clinicId, conversationId);
    if (conversation) conversation.intent = intent;
  }

  async setBookingDraft(
    clinicId: string,
    conversationId: string,
    draft: Omit<BookingDraft, "updatedAt">,
  ): Promise<BookingDraft> {
    const conversation = this.live(clinicId, conversationId);
    if (!conversation) throw new Error("Диалог не найден");
    const created: BookingDraft = {
      ...draft,
      offeredSlots: draft.offeredSlots.map((slot) => ({ ...slot })),
      updatedAt: new Date().toISOString(),
    };
    conversation.bookingDraft = created;
    return created;
  }

  async clearBookingDraft(clinicId: string, conversationId: string): Promise<void> {
    const conversation = this.live(clinicId, conversationId);
    if (conversation) conversation.bookingDraft = null;
  }

  async getAgentSettings(clinicId: string): Promise<AgentSettings> {
    const settings = state().agentSettings.find((item) => item.clinicId === clinicId);
    if (!settings) throw new Error("Настройки не найдены");
    return settings;
  }

  async updateAgentSettings(clinicId: string, patch: Partial<AgentSettings>) {
    const settings = await this.getAgentSettings(clinicId);
    Object.assign(settings, patch, { clinicId });
    return settings;
  }

  async markReminderSent(clinicId: string, appointmentId: string, sentAt: string) {
    const appointment = state().appointments.find(
      (item) => item.clinicId === clinicId && item.id === appointmentId,
    );
    if (!appointment) throw new Error("Запись не найдена");
    appointment.reminderSentAt = sentAt;
    return appointment;
  }

  async resetSandbox(
    clinicId: string,
    clinic: Clinic,
    settings: AgentSettings,
    options: { clearActivity: boolean },
  ): Promise<void> {
    assertSandbox(clinicId, clinic.id);
    const data = state();

    data.services = data.services.filter((item) => item.clinicId !== clinicId);
    data.staff = data.staff.filter((item) => item.clinicId !== clinicId);
    data.availability = data.availability.filter((item) => item.clinicId !== clinicId);
    data.availabilityExceptions = data.availabilityExceptions.filter(
      (item) => item.clinicId !== clinicId,
    );

    if (options.clearActivity) {
      data.appointments = data.appointments.filter((item) => item.clinicId !== clinicId);
      data.conversations = data.conversations.filter(
        (item) => item.clinicId !== clinicId,
      );
    }

    data.clinics = data.clinics.filter((item) => item.id !== clinicId);
    data.clinics.push({ ...clinic, id: clinicId });
    data.agentSettings = data.agentSettings.filter((item) => item.clinicId !== clinicId);
    data.agentSettings.push({ ...settings, clinicId });
  }

  async getDashboard(clinicId: string): Promise<DashboardSummary> {
    return buildDashboard(
      await this.getClinic(clinicId),
      await this.listConversations(clinicId),
      await this.listAppointments(clinicId),
      await this.listServices(clinicId),
      await this.listStaff(clinicId),
      await this.listAvailability(clinicId),
      await this.getAgentSettings(clinicId),
    );
  }
}

/**
 * Сводка для дашборда. Вынесена из класса, чтобы обе реализации считали метрики
 * одинаково: расхождение здесь означало бы разные цифры в тестах и в проде.
 */
export function buildDashboard(
  clinic: Clinic,
  conversations: Conversation[],
  appointments: Appointment[],
  services: DentalService[],
  staff: StaffMember[],
  availability: AvailabilityRule[],
  agentSettings: AgentSettings,
): DashboardSummary {
  const upcoming = appointments.filter(
    (item) => item.status === "confirmed" && new Date(item.startsAt) > new Date(),
  );
  const completedByAgent = conversations.filter(
    (item) => item.status === "resolved",
  ).length;
  const rate = conversations.length
    ? Math.round((completedByAgent / conversations.length) * 100)
    : 0;

  return {
    clinic,
    metrics: {
      newConversations: conversations.filter((item) => item.unreadCount > 0).length,
      lostConversations: 0,
      upcomingAppointments: upcoming.length,
      waitingHuman: conversations.filter((item) => item.status === "waiting_human")
        .length,
      automationRate: rate,
    },
    services,
    staff,
    availability,
    appointments: upcoming.toSorted((a, b) => a.startsAt.localeCompare(b.startsAt)),
    conversations,
    agentSettings,
  };
}
