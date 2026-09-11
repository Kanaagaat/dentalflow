import { randomUUID } from "node:crypto";
import { formatPhone, isDialablePhone, phoneKey } from "@/lib/data/phone";
import {
  createSeedData,
  derivePatientsFromHistory,
  type SeedData,
} from "@/lib/data/seed";
import type {
  AgentSettings,
  Appointment,
  AvailabilityException,
  AvailabilityRule,
  Conversation,
  DashboardSummary,
  DentalService,
  Message,
  MessageDeliveryStatus,
  Patient,
  PatientSource,
} from "@/lib/domain-types";

declare global {
  var dentalFlowStore: SeedData | undefined;
}

function state(): SeedData {
  globalThis.dentalFlowStore ??= createSeedData();
  // Next.js keeps module globals during Fast Refresh. Fill newly added fields so
  // an already running local pilot does not need a restart after a schema change.
  const data = globalThis.dentalFlowStore;
  data.availabilityExceptions ??= [];
  data.patients ??= [];
  // Справочник пациентов появился позже. Один раз на процесс он дополняется из
  // существующих записей и диалогов, поэтому уже запущенный пилот не ждёт
  // перезапуска, а удалённые вручную карточки не возвращаются.
  if (!data.patientsBackfilled) {
    const known = new Set(data.patients.map((patient) => patient.phoneKey));
    for (const patient of derivePatientsFromHistory(
      data.clinic.id,
      data.appointments,
      data.conversations,
    )) {
      if (!known.has(patient.phoneKey)) data.patients.push(patient);
    }
    data.patientsBackfilled = true;
  }
  data.agentSettings.remindersEnabled ??= true;
  data.agentSettings.reminderLeadHours ??= 2;
  for (const appointment of data.appointments) {
    appointment.reminderSentAt ??= null;
  }
  return data;
}

export class DemoDentalRepository {
  getClinic(clinicId: string) {
    const clinic = state().clinic;
    if (clinic.id !== clinicId) throw new Error("Клиника не найдена");
    return clinic;
  }

  listServices(clinicId: string): DentalService[] {
    return state().services.filter((item) => item.clinicId === clinicId);
  }

  updateService(clinicId: string, serviceId: string, patch: Partial<DentalService>) {
    const item = state().services.find(
      (service) => service.id === serviceId && service.clinicId === clinicId,
    );
    if (!item) throw new Error("Услуга не найдена");
    Object.assign(item, patch, { id: item.id, clinicId: item.clinicId });
    return item;
  }

  upsertService(clinicId: string, service: DentalService): DentalService {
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

  listAvailability(clinicId: string): AvailabilityRule[] {
    return state().availability.filter((item) => item.clinicId === clinicId);
  }

  updateAvailability(
    clinicId: string,
    ruleId: string,
    patch: Partial<AvailabilityRule>,
  ) {
    const item = state().availability.find(
      (rule) => rule.id === ruleId && rule.clinicId === clinicId,
    );
    if (!item) throw new Error("Интервал не найден");
    Object.assign(item, patch, { id: item.id, clinicId: item.clinicId });
    return item;
  }

  upsertAvailabilityByDay(
    clinicId: string,
    rule: AvailabilityRule,
  ): AvailabilityRule {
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

  listAvailabilityExceptions(clinicId: string): AvailabilityException[] {
    return state().availabilityExceptions
      .filter((item) => item.clinicId === clinicId)
      .toSorted((left, right) => left.startDate.localeCompare(right.startDate));
  }

  addAvailabilityException(
    clinicId: string,
    input: Omit<AvailabilityException, "id" | "clinicId">,
  ): AvailabilityException {
    if (input.startDate > input.endDate) {
      throw new Error("Дата начала должна быть раньше даты окончания");
    }
    const created: AvailabilityException = {
      ...input,
      id: randomUUID(),
      clinicId,
    };
    state().availabilityExceptions.push(created);
    return created;
  }

  deleteAvailabilityException(clinicId: string, id: string): boolean {
    const before = state().availabilityExceptions.length;
    state().availabilityExceptions = state().availabilityExceptions.filter(
      (item) => !(item.clinicId === clinicId && item.id === id),
    );
    return state().availabilityExceptions.length !== before;
  }

  listPatients(clinicId: string): Patient[] {
    return state()
      .patients.filter((item) => item.clinicId === clinicId)
      .toSorted((left, right) => left.name.localeCompare(right.name, "ru-RU"));
  }

  getPatient(clinicId: string, patientId: string): Patient | undefined {
    return state().patients.find(
      (item) => item.id === patientId && item.clinicId === clinicId,
    );
  }

  findPatientByPhone(clinicId: string, phone: string): Patient | undefined {
    const key = phoneKey(phone);
    if (!key) return undefined;
    return state().patients.find(
      (item) => item.clinicId === clinicId && item.phoneKey === key,
    );
  }

  createPatient(
    clinicId: string,
    input: { name: string; phone: string; birthDate?: string | null; notes?: string | null },
    source: PatientSource = "manual",
  ): Patient {
    const name = input.name.trim();
    if (!name) throw new Error("Укажите имя пациента");
    if (!isDialablePhone(input.phone)) throw new Error("Укажите телефон в рабочем формате");
    if (this.findPatientByPhone(clinicId, input.phone)) {
      throw new Error("Пациент с таким телефоном уже есть");
    }

    const now = new Date().toISOString();
    const patient: Patient = {
      id: randomUUID(),
      clinicId,
      name,
      phone: formatPhone(input.phone),
      phoneKey: phoneKey(input.phone),
      birthDate: input.birthDate?.trim() || null,
      notes: input.notes?.trim() || null,
      source,
      createdAt: now,
      updatedAt: now,
    };
    state().patients.push(patient);
    return patient;
  }

  updatePatient(
    clinicId: string,
    patientId: string,
    patch: { name?: string; phone?: string; birthDate?: string | null; notes?: string | null },
  ): Patient {
    const patient = this.getPatient(clinicId, patientId);
    if (!patient) throw new Error("Пациент не найден");

    if (patch.name !== undefined) {
      const name = patch.name.trim();
      if (!name) throw new Error("Укажите имя пациента");
      patient.name = name;
    }
    if (patch.phone !== undefined) {
      if (!isDialablePhone(patch.phone)) throw new Error("Укажите телефон в рабочем формате");
      const key = phoneKey(patch.phone);
      const duplicate = this.findPatientByPhone(clinicId, patch.phone);
      if (duplicate && duplicate.id !== patient.id) {
        throw new Error("Пациент с таким телефоном уже есть");
      }
      patient.phone = formatPhone(patch.phone);
      patient.phoneKey = key;
    }
    if (patch.birthDate !== undefined) patient.birthDate = patch.birthDate || null;
    if (patch.notes !== undefined) patient.notes = patch.notes || null;
    patient.updatedAt = new Date().toISOString();
    return patient;
  }

  deletePatient(clinicId: string, patientId: string): boolean {
    const before = state().patients.length;
    state().patients = state().patients.filter(
      (item) => !(item.clinicId === clinicId && item.id === patientId),
    );
    return state().patients.length !== before;
  }

  /**
   * Opens a client card the first time a person books or writes. The directory
   * therefore fills itself and the owner only edits what the agent could not
   * know — the note, the birthday, the real spelling of the name.
   */
  ensurePatient(
    clinicId: string,
    input: { name: string; phone: string },
    source: PatientSource,
  ): Patient | null {
    if (!isDialablePhone(input.phone)) return null;
    const existing = this.findPatientByPhone(clinicId, input.phone);
    if (existing) return existing;
    try {
      return this.createPatient(clinicId, { name: input.name, phone: input.phone }, source);
    } catch {
      return null;
    }
  }

  listAppointments(clinicId: string): Appointment[] {
    return state().appointments.filter((item) => item.clinicId === clinicId);
  }

  updateAppointment(
    clinicId: string,
    appointmentId: string,
    patch: Pick<Partial<Appointment>, "notes" | "status">,
  ): Appointment {
    const appointment = state().appointments.find(
      (item) => item.clinicId === clinicId && item.id === appointmentId,
    );
    if (!appointment) throw new Error("Запись не найдена");
    Object.assign(appointment, patch, { id: appointment.id, clinicId });
    return appointment;
  }

  createAppointment(
    clinicId: string,
    input: Omit<Appointment, "id" | "clinicId" | "createdAt" | "status">,
  ): Appointment {
    const startsAt = new Date(input.startsAt).getTime();
    const endsAt = new Date(input.endsAt).getTime();
    const overlap = this.listAppointments(clinicId).some((item) => {
      if (item.status !== "confirmed") return false;
      const existingStart = new Date(item.startsAt).getTime();
      const existingEnd = new Date(item.endsAt).getTime();
      return startsAt < existingEnd && endsAt > existingStart;
    });
    if (overlap) throw new Error("Это время уже занято");

    const appointment: Appointment = {
      ...input,
      id: randomUUID(),
      clinicId,
      status: "confirmed",
      reminderSentAt: input.reminderSentAt ?? null,
      createdAt: new Date().toISOString(),
    };
    state().appointments.push(appointment);
    this.ensurePatient(
      clinicId,
      { name: input.patientName, phone: input.patientPhone },
      input.source === "admin" ? "manual" : input.source,
    );
    return appointment;
  }

  listConversations(clinicId: string): Conversation[] {
    return state().conversations
      .filter((item) => item.clinicId === clinicId)
      .toSorted((a, b) => b.lastMessageAt.localeCompare(a.lastMessageAt));
  }

  getConversation(clinicId: string, conversationId: string): Conversation | undefined {
    return state().conversations.find(
      (item) => item.id === conversationId && item.clinicId === clinicId,
    );
  }

  ensureConversation(
    clinicId: string,
    conversationId: string,
    patientName: string,
    phoneMasked: string,
  ): Conversation {
    const existing = this.getConversation(clinicId, conversationId);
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
    };
    state().conversations.push(conversation);
    this.ensurePatient(clinicId, { name: patientName, phone: phoneMasked }, "whatsapp");
    return conversation;
  }

  addMessage(
    clinicId: string,
    conversationId: string,
    message: Omit<Message, "id" | "clinicId" | "conversationId" | "createdAt">,
  ): Message {
    const conversation = this.getConversation(clinicId, conversationId);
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
    return created;
  }

  getMessage(clinicId: string, conversationId: string, messageId: string): Message | null {
    const conversation = this.getConversation(clinicId, conversationId);
    return conversation?.messages.find((item) => item.id === messageId) ?? null;
  }

  /**
   * Результат отправки живёт рядом с сообщением. Иначе «не доставлено» видно
   * только в логах сервера, а владелец видит молчащий номер и ничего больше.
   */
  setMessageDelivery(
    clinicId: string,
    conversationId: string,
    messageId: string,
    delivery: {
      status: MessageDeliveryStatus;
      error?: string | null;
      externalId?: string | null;
    },
  ): Message | null {
    const conversation = this.getConversation(clinicId, conversationId);
    const message = conversation?.messages.find((item) => item.id === messageId);
    if (!message) return null;
    message.deliveryStatus = delivery.status;
    message.deliveryError = delivery.error ?? null;
    if (delivery.externalId) message.externalId = delivery.externalId;
    return message;
  }

  hasExternalMessage(clinicId: string, externalId: string): boolean {
    return state().conversations.some(
      (conversation) =>
        conversation.clinicId === clinicId &&
        conversation.messages.some((message) => message.externalId === externalId),
    );
  }

  markHandoff(clinicId: string, conversationId: string, reason: string) {
    const conversation = this.getConversation(clinicId, conversationId);
    if (!conversation) throw new Error("Диалог не найден");
    conversation.status = "waiting_human";
    conversation.handoffReason = reason;
  }

  takeConversation(clinicId: string, conversationId: string) {
    const conversation = this.getConversation(clinicId, conversationId);
    if (!conversation) throw new Error("Диалог не найден");
    conversation.status = "human_active";
    conversation.unreadCount = 0;
    return conversation;
  }

  releaseConversation(clinicId: string, conversationId: string) {
    const conversation = this.getConversation(clinicId, conversationId);
    if (!conversation) throw new Error("Диалог не найден");
    conversation.status = "agent_active";
    conversation.handoffReason = null;
    return conversation;
  }

  updateConversationIntent(clinicId: string, conversationId: string, intent: string) {
    const conversation = this.getConversation(clinicId, conversationId);
    if (conversation) conversation.intent = intent;
  }

  getAgentSettings(clinicId: string): AgentSettings {
    const settings = state().agentSettings;
    if (settings.clinicId !== clinicId) throw new Error("Настройки не найдены");
    return settings;
  }

  updateAgentSettings(clinicId: string, patch: Partial<AgentSettings>) {
    const settings = this.getAgentSettings(clinicId);
    Object.assign(settings, patch, { clinicId });
    return settings;
  }

  markReminderSent(clinicId: string, appointmentId: string, sentAt: string) {
    const appointment = state().appointments.find(
      (item) => item.clinicId === clinicId && item.id === appointmentId,
    );
    if (!appointment) throw new Error("Запись не найдена");
    appointment.reminderSentAt = sentAt;
    return appointment;
  }

  getDashboard(clinicId: string): DashboardSummary {
    const conversations = this.listConversations(clinicId);
    const appointments = this.listAppointments(clinicId);
    const upcoming = appointments.filter(
      (item) => item.status === "confirmed" && new Date(item.startsAt) > new Date(),
    );
    const completedByAgent = conversations.filter((item) => item.status === "resolved").length;
    const rate = conversations.length
      ? Math.round((completedByAgent / conversations.length) * 100)
      : 0;
    return {
      clinic: this.getClinic(clinicId),
      metrics: {
        newConversations: conversations.filter((item) => item.unreadCount > 0).length,
        lostConversations: 6,
        upcomingAppointments: upcoming.length,
        waitingHuman: conversations.filter((item) => item.status === "waiting_human").length,
        automationRate: rate,
      },
      services: this.listServices(clinicId),
      availability: this.listAvailability(clinicId),
      appointments: upcoming.toSorted((a, b) => a.startsAt.localeCompare(b.startsAt)),
      conversations,
      agentSettings: this.getAgentSettings(clinicId),
    };
  }
}

export const dentalRepository = new DemoDentalRepository();
