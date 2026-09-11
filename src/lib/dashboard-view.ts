import { formatPhone, phoneHref, phoneKey } from "@/lib/data/phone";
import { dentalRepository } from "@/lib/data/repository";
import { DEMO_CLINIC_ID } from "@/lib/data/seed";
import type {
  Appointment as DashboardAppointment,
  ConversationDetail,
  ConversationStatus,
  ConversationSummary,
  HandoffReason,
  Message as DashboardMessage,
  Overview,
  Patient as DashboardPatient,
} from "@/lib/types";
import type {
  Appointment,
  Conversation,
  Message,
  Patient,
} from "@/lib/domain-types";

function handoffReason(reason: string | null): HandoffReason | null {
  if (!reason) return null;
  const value = reason.toLocaleLowerCase("ru-RU");
  if (value.includes("сроч") || value.includes("боль") || value.includes("медицин")) {
    return "emergency";
  }
  if (value.includes("попросил") || value.includes("человек")) return "patient_request";
  if (value.includes("занят") || value.includes("конфликт")) return "booking_conflict";
  return "low_confidence";
}

function conversationStatus(conversation: Conversation): ConversationStatus {
  if (conversation.status === "waiting_human") return "needs_human";
  if (conversation.status === "human_active") return "human_active";
  if (conversation.status === "resolved") return "resolved";
  if (conversation.unreadCount > 0) return "new";
  return "agent_active";
}

function waitingMinutes(conversation: Conversation): number | null {
  if (conversation.status !== "waiting_human") return null;
  return Math.max(
    0,
    Math.floor((Date.now() - new Date(conversation.lastMessageAt).getTime()) / 60_000),
  );
}

export function mapCoreConversationSummary(
  conversation: Conversation,
): ConversationSummary {
  const lastMessage = conversation.messages.at(-1);
  return {
    id: conversation.id,
    patientName: conversation.patientName,
    patientPhone: conversation.phoneMasked,
    status: conversationStatus(conversation),
    handoffReason: handoffReason(conversation.handoffReason),
    lastMessageAt: conversation.lastMessageAt,
    lastMessagePreview: lastMessage?.body ?? conversation.intent,
    waitingMinutes: waitingMinutes(conversation),
  };
}

function mapCoreMessage(message: Message): DashboardMessage {
  return {
    id: message.id,
    sender: message.role,
    text: message.body,
    sentAt: message.createdAt,
    delivery: message.deliveryStatus
      ? { status: message.deliveryStatus, error: message.deliveryError ?? null }
      : null,
  };
}

export function mapCoreConversation(conversation: Conversation): ConversationDetail {
  return {
    ...mapCoreConversationSummary(conversation),
    messages: conversation.messages.map(mapCoreMessage),
  };
}

export function listDashboardConversations(filters?: {
  status?: ConversationStatus | "all";
  query?: string;
}): ConversationSummary[] {
  const query = filters?.query?.trim().toLocaleLowerCase("ru-RU") ?? "";
  return dentalRepository
    .listConversations(DEMO_CLINIC_ID)
    .map(mapCoreConversationSummary)
    .filter((item) => !filters?.status || filters.status === "all" || item.status === filters.status)
    .filter(
      (item) =>
        !query ||
        item.patientName.toLocaleLowerCase("ru-RU").includes(query) ||
        item.patientPhone.replace(/\s/g, "").includes(query.replace(/\s/g, "")),
    );
}

export function getDashboardConversation(id: string): ConversationDetail | null {
  const conversation = dentalRepository.getConversation(DEMO_CLINIC_ID, id);
  return conversation ? mapCoreConversation(conversation) : null;
}

export function mapCoreAppointment(appointment: Appointment): DashboardAppointment {
  const service = dentalRepository
    .listServices(DEMO_CLINIC_ID)
    .find((item) => item.id === appointment.serviceId);
  return {
    id: appointment.id,
    patientName: appointment.patientName,
    patientPhone: appointment.patientPhone,
    serviceId: appointment.serviceId,
    serviceName: service?.name ?? "Стоматологический приём",
    start: appointment.startsAt,
    end: appointment.endsAt,
    status: appointment.status,
    source: appointment.source === "whatsapp" ? "agent" : "manual",
    notes: appointment.notes ?? null,
    reminderStatus: !dentalRepository.getAgentSettings(DEMO_CLINIC_ID).remindersEnabled
      ? "disabled"
      : appointment.reminderSentAt
        ? "sent"
        : "pending",
  };
}

/**
 * A client card is a join, not a table: the phone number links the directory
 * with appointments and the WhatsApp conversation, so the owner sees one person
 * instead of three records.
 */
export function mapCorePatient(patient: Patient): DashboardPatient {
  const appointments = dentalRepository
    .listAppointments(DEMO_CLINIC_ID)
    .filter(
      (item) =>
        item.status !== "cancelled" && phoneKey(item.patientPhone) === patient.phoneKey,
    )
    .toSorted((left, right) => left.startsAt.localeCompare(right.startsAt));

  const now = Date.now();
  const past = appointments.filter((item) => new Date(item.endsAt).getTime() <= now);
  const upcoming = appointments.find((item) => new Date(item.endsAt).getTime() > now);
  const conversation = dentalRepository
    .listConversations(DEMO_CLINIC_ID)
    .find((item) => phoneKey(item.phoneMasked) === patient.phoneKey);

  return {
    id: patient.id,
    name: patient.name,
    phone: formatPhone(patient.phone),
    phoneHref: phoneHref(patient.phone),
    birthDate: patient.birthDate,
    notes: patient.notes,
    source: patient.source,
    createdAt: patient.createdAt,
    appointmentsCount: appointments.length,
    lastVisitAt: past.at(-1)?.startsAt ?? null,
    nextVisitAt: upcoming?.startsAt ?? null,
    conversationId: conversation?.id ?? null,
  };
}

export function listDashboardPatients(): DashboardPatient[] {
  return dentalRepository.listPatients(DEMO_CLINIC_ID).map(mapCorePatient);
}

export function listDashboardAppointments(): DashboardAppointment[] {
  return dentalRepository
    .listAppointments(DEMO_CLINIC_ID)
    .toSorted((left, right) => left.startsAt.localeCompare(right.startsAt))
    .map(mapCoreAppointment);
}

export function getDashboardOverview(): Overview {
  const conversations = listDashboardConversations();
  const appointments = listDashboardAppointments().filter(
    (item) => item.status !== "cancelled" && new Date(item.end).getTime() > Date.now(),
  );
  return {
    newConversationsCount: conversations.filter((item) => item.status === "new").length,
    // Baseline measured manually before the pilot. Live loss metrics replace it after launch.
    lostConversationsCount: 6,
    handoffQueueCount: conversations.filter((item) => item.status === "needs_human").length,
    upcomingAppointments: appointments,
    handoffQueue: conversations.filter((item) => item.status === "needs_human"),
    newConversations: conversations.filter((item) => item.status === "new"),
  };
}
