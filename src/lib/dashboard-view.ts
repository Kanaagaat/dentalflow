import { dentalRepository } from "@/lib/data/repository";
import { staffLabel } from "@/lib/staff/roster";
import type {
  Appointment as DashboardAppointment,
  ConversationDetail,
  ConversationStatus,
  ConversationSummary,
  HandoffReason,
  Message as DashboardMessage,
  Overview,
} from "@/lib/types";
import type {
  Appointment,
  Conversation,
  DentalService,
  Message,
  StaffMember,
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

/**
 * Через сколько молчания обращение считается потерянным.
 *
 * Двое суток — граница, после которой пациент почти наверняка записался в другую
 * клинику. Метрика существует ради одного вопроса владельца: сколько обращений
 * ушло, пока никто не ответил.
 */
const LOST_AFTER_MS = 48 * 60 * 60_000;

function isLost(conversation: Conversation): boolean {
  if (conversation.status === "resolved") return false;
  // Потерян не «давний» диалог, а тот, где последним написал пациент и ответа
  // не было. Диалог, закончившийся ответом клиники, потерянным не считается.
  if (conversation.messages.at(-1)?.role !== "patient") return false;
  return Date.now() - new Date(conversation.lastMessageAt).getTime() > LOST_AFTER_MS;
}

function conversationStatus(conversation: Conversation): ConversationStatus {
  if (conversation.status === "resolved") return "resolved";
  if (isLost(conversation)) return "lost";
  if (conversation.status === "waiting_human") return "needs_human";
  if (conversation.status === "human_active") return "human_active";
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

export async function listDashboardConversations(
  clinicId: string,
  filters?: {
    status?: ConversationStatus | "all";
    query?: string;
  },
): Promise<ConversationSummary[]> {
  const query = filters?.query?.trim().toLocaleLowerCase("ru-RU") ?? "";
  return (await dentalRepository.listConversations(clinicId))
    .map(mapCoreConversationSummary)
    .filter((item) => !filters?.status || filters.status === "all" || item.status === filters.status)
    .filter(
      (item) =>
        !query ||
        item.patientName.toLocaleLowerCase("ru-RU").includes(query) ||
        item.patientPhone.replace(/\s/g, "").includes(query.replace(/\s/g, "")),
    );
}

export async function getDashboardConversation(
  clinicId: string,
  id: string,
): Promise<ConversationDetail | null> {
  const conversation = await dentalRepository.getConversation(clinicId, id);
  return conversation ? mapCoreConversation(conversation) : null;
}

/**
 * Справочные данные для отображения записей.
 *
 * Загружаются один раз на список, а не на каждую запись: против Postgres
 * обращение внутри `map` превращает календарь из двадцати приёмов в сорок
 * отдельных запросов к базе.
 */
export interface AppointmentLookup {
  services: DentalService[];
  staff: StaffMember[];
  remindersEnabled: boolean;
}

export async function loadAppointmentLookup(
  clinicId: string,
): Promise<AppointmentLookup> {
  const [services, staff, settings] = await Promise.all([
    dentalRepository.listServices(clinicId),
    dentalRepository.listStaff(clinicId),
    dentalRepository.getAgentSettings(clinicId),
  ]);
  return { services, staff, remindersEnabled: settings.remindersEnabled };
}

/**
 * Статус для экрана.
 *
 * «Сделано» вычисляется, а не хранится: в базе приём как был подтверждённым,
 * так и остаётся, а время окончания и так лежит в записи. Отдельного поля и
 * ночного задания, которое его проставляет, для этого не нужно — а отменённый
 * приём прошедшим временем «сделанным» не становится.
 */
function appointmentStatus(
  appointment: Appointment,
  now: number,
): DashboardAppointment["status"] {
  if (appointment.status !== "confirmed") return appointment.status;
  return new Date(appointment.endsAt).getTime() <= now ? "completed" : "confirmed";
}

export function mapCoreAppointment(
  appointment: Appointment,
  lookup: AppointmentLookup,
  now = Date.now(),
): DashboardAppointment {
  const service = lookup.services.find((item) => item.id === appointment.serviceId);
  // Удалённый сотрудник оставляет запись без имени врача, а не без записи:
  // пациент о приёме уже знает.
  const staff = appointment.staffId
    ? lookup.staff.find((item) => item.id === appointment.staffId)
    : undefined;
  return {
    id: appointment.id,
    patientName: appointment.patientName,
    patientPhone: appointment.patientPhone,
    serviceId: appointment.serviceId,
    serviceName: service?.name ?? "Стоматологический приём",
    staffName: staff ? staffLabel(staff) : null,
    start: appointment.startsAt,
    end: appointment.endsAt,
    status: appointmentStatus(appointment, now),
    source: appointment.source === "whatsapp" ? "agent" : "manual",
    notes: appointment.notes ?? null,
    reminderStatus: !lookup.remindersEnabled
      ? "disabled"
      : appointment.reminderSentAt
        ? "sent"
        : "pending",
  };
}

export async function listDashboardAppointments(
  clinicId: string,
): Promise<DashboardAppointment[]> {
  const [appointments, lookup] = await Promise.all([
    dentalRepository.listAppointments(clinicId),
    loadAppointmentLookup(clinicId),
  ]);
  const now = Date.now();
  return appointments
    .toSorted((left, right) => left.startsAt.localeCompare(right.startsAt))
    .map((appointment) => mapCoreAppointment(appointment, lookup, now));
}

export async function getDashboardOverview(clinicId: string): Promise<Overview> {
  const conversations = await listDashboardConversations(clinicId);
  const appointments = (await listDashboardAppointments(clinicId)).filter(
    (item) => item.status !== "cancelled" && new Date(item.end).getTime() > Date.now(),
  );
  return {
    newConversationsCount: conversations.filter((item) => item.status === "new").length,
    // Раньше здесь стояла шестёрка, измеренная вручную до пилота. На экране она
    // выглядела как живая метрика и не менялась ни при каких действиях владельца.
    lostConversationsCount: conversations.filter((item) => item.status === "lost").length,
    handoffQueueCount: conversations.filter((item) => item.status === "needs_human").length,
    upcomingAppointments: appointments,
    handoffQueue: conversations.filter((item) => item.status === "needs_human"),
    newConversations: conversations.filter((item) => item.status === "new"),
  };
}
