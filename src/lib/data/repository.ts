import { randomUUID } from "node:crypto";
import { createSeedData, type SeedData } from "@/lib/data/seed";
import type {
  AgentSettings,
  Appointment,
  AvailabilityException,
  AvailabilityRule,
  BookingDraft,
  Conversation,
  DashboardSummary,
  DentalService,
  Message,
  MessageDeliveryStatus,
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
  data.agentSettings.remindersEnabled ??= true;
  data.agentSettings.reminderLeadHours ??= 2;
  for (const appointment of data.appointments) {
    appointment.reminderSentAt ??= null;
  }
  for (const conversation of data.conversations) {
    conversation.bookingDraft ??= null;
    if (
      conversation.status === "waiting_human" &&
      conversation.handoffReason === "Услуга не настроена"
    ) {
      conversation.status = "agent_active";
      conversation.handoffReason = null;
    }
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

  upsertAvailabilityException(
    clinicId: string,
    exception: AvailabilityException,
  ): AvailabilityException {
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

  deleteAvailabilityException(clinicId: string, id: string): boolean {
    const before = state().availabilityExceptions.length;
    state().availabilityExceptions = state().availabilityExceptions.filter(
      (item) => !(item.clinicId === clinicId && item.id === id),
    );
    return state().availabilityExceptions.length !== before;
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
      bookingDraft: null,
    };
    state().conversations.push(conversation);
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

  /** Ответ агента на конкретное входящее сообщение Meta. */
  findReplyMessage(clinicId: string, externalId: string): Message | null {
    for (const conversation of state().conversations) {
      if (conversation.clinicId !== clinicId) continue;
      const message = conversation.messages.findLast(
        (item) => item.role === "agent" && item.replyToExternalId === externalId,
      );
      if (message) return message;
    }
    return null;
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
    },
  ): Message | null {
    const message = this.getMessage(clinicId, conversationId, messageId);
    if (!message) return null;
    message.deliveryStatus = delivery.status;
    message.deliveryError = delivery.error ?? null;
    return message;
  }

  hasExternalMessage(clinicId: string, externalId: string): boolean {
    return state().conversations.some(
      (conversation) =>
        conversation.clinicId === clinicId &&
        conversation.messages.some((message) => message.externalId === externalId),
    );
  }

  hasDeliveredExternalReply(clinicId: string, externalId: string): boolean {
    return state().conversations.some(
      (conversation) =>
        conversation.clinicId === clinicId &&
        conversation.messages.some(
          (message) =>
            message.externalId === externalId && Boolean(message.replyDeliveredAt),
        ),
    );
  }

  markExternalReplyDelivered(
    clinicId: string,
    externalId: string,
    deliveredAt = new Date().toISOString(),
  ): boolean {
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

  setBookingDraft(
    clinicId: string,
    conversationId: string,
    draft: Omit<BookingDraft, "updatedAt">,
  ): BookingDraft {
    const conversation = this.getConversation(clinicId, conversationId);
    if (!conversation) throw new Error("Диалог не найден");
    const created: BookingDraft = {
      ...draft,
      offeredSlots: draft.offeredSlots.map((slot) => ({ ...slot })),
      updatedAt: new Date().toISOString(),
    };
    conversation.bookingDraft = created;
    return created;
  }

  clearBookingDraft(clinicId: string, conversationId: string): void {
    const conversation = this.getConversation(clinicId, conversationId);
    if (conversation) conversation.bookingDraft = null;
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
