import { dentalRepository } from "@/lib/data/repository";
import { staffLabel } from "@/lib/staff/roster";
import { loadReminderHolds, reminderOnHold, type StaffAbsence } from "@/lib/booking/absences";
import { formatPhone, isDialablePhone, phoneHref, phoneKey } from "@/lib/data/phone";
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
  DentalService,
  Message,
  Patient,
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
  /** Отсутствия врачей: записи на их дни остаются без напоминания. */
  absences?: StaffAbsence[];
  timeZone?: string;
}

export async function loadAppointmentLookup(
  clinicId: string,
): Promise<AppointmentLookup> {
  const [services, staff, settings, holds] = await Promise.all([
    dentalRepository.listServices(clinicId),
    dentalRepository.listStaff(clinicId),
    dentalRepository.getAgentSettings(clinicId),
    loadReminderHolds(clinicId),
  ]);
  return {
    services,
    staff,
    remindersEnabled: settings.remindersEnabled,
    absences: holds.absences,
    timeZone: holds.timeZone,
  };
}

/**
 * Статус для экрана.
 *
 * «Завершена» вычисляется, а не хранится: в базе приём как был подтверждённым,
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
    staffId: appointment.staffId ?? null,
    staffName: staff ? staffLabel(staff) : null,
    start: appointment.startsAt,
    end: appointment.endsAt,
    status: appointmentStatus(appointment, now),
    source: appointment.source === "whatsapp" ? "agent" : "manual",
    notes: appointment.notes ?? null,
    rescheduledAt: appointment.rescheduledAt ?? null,
    reminderStatus: !lookup.remindersEnabled
      ? "disabled"
      : appointment.reminderSentAt
        ? "sent"
        : lookup.absences &&
            lookup.timeZone &&
            reminderOnHold(appointment, lookup.absences, lookup.timeZone)
          ? "paused"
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

/**
 * Картотека пациентов.
 *
 * Список — объединение двух источников: строк, заведённых владельцем, и людей,
 * известных клинике только по записям и диалогам. Второе не хранится: пока
 * человек существует лишь как запись на приём, отдельная строка в картотеке
 * была бы копией, которая расходится с расписанием при первой же отмене.
 *
 * У собранной карточки идентификатор вида `derived_7700…` — по нему правка
 * понимает, что строку нужно сначала создать.
 */
const DERIVED_PREFIX = "derived_";

export function isDerivedPatientId(id: string): boolean {
  return id.startsWith(DERIVED_PREFIX);
}

interface KnownPerson {
  name: string;
  phone: string;
  source: Patient["source"];
}

/**
 * Люди из записей и диалогов, по одному на номер.
 *
 * Имя берётся из записи, а не из диалога: в записи его ввёл человек, а в
 * диалоге оно приходит из профиля WhatsApp и часто оказывается «Пациент
 * WhatsApp». Источник — наоборот: наличие переписки важнее того, каким путём
 * создалась запись, иначе человек, записавшийся через агента, значился бы
 * заведённым из теста.
 */
function knownPeople(
  appointments: Appointment[],
  conversations: Conversation[],
): Map<string, KnownPerson> {
  const people = new Map<string, KnownPerson>();
  const add = (name: string, phone: string, source: Patient["source"]) => {
    if (!isDialablePhone(phone)) return;
    const key = phoneKey(phone);
    const existing = people.get(key);
    if (!existing) {
      people.set(key, { name: name.trim() || "Пациент", phone, source });
      return;
    }
    if (source === "whatsapp") existing.source = "whatsapp";
  };
  for (const appointment of appointments) {
    add(
      appointment.patientName,
      appointment.patientPhone,
      appointment.source === "admin" ? "manual" : appointment.source,
    );
  }
  for (const conversation of conversations) {
    add(conversation.patientName, conversation.phoneMasked, "whatsapp");
  }
  return people;
}

interface PatientCardInput {
  id: string;
  name: string;
  phone: string;
  phoneKey: string;
  birthDate: string | null;
  notes: string | null;
  source: Patient["source"];
  createdAt: string;
  derived: boolean;
}

function buildPatientCard(
  base: PatientCardInput,
  appointments: Appointment[],
  conversations: Conversation[],
  now: number,
): DashboardPatient {
  const own = appointments
    .filter(
      (item) =>
        item.status !== "cancelled" && phoneKey(item.patientPhone) === base.phoneKey,
    )
    .toSorted((left, right) => left.startsAt.localeCompare(right.startsAt));
  const past = own.filter((item) => new Date(item.endsAt).getTime() <= now);
  const upcoming = own.find((item) => new Date(item.endsAt).getTime() > now);
  const conversation = conversations.find(
    (item) => phoneKey(item.phoneMasked) === base.phoneKey,
  );

  return {
    id: base.id,
    name: base.name,
    phone: formatPhone(base.phone),
    phoneHref: phoneHref(base.phone),
    birthDate: base.birthDate,
    notes: base.notes,
    source: base.source,
    createdAt: base.createdAt,
    appointmentsCount: own.length,
    lastVisitAt: past.at(-1)?.startsAt ?? null,
    nextVisitAt: upcoming?.startsAt ?? null,
    conversationId: conversation?.id ?? null,
    derived: base.derived,
  };
}

export function mapCorePatient(
  patient: Patient,
  appointments: Appointment[],
  conversations: Conversation[],
  now = Date.now(),
): DashboardPatient {
  return buildPatientCard(
    { ...patient, derived: false },
    appointments,
    conversations,
    now,
  );
}

export async function listDashboardPatients(
  clinicId: string,
): Promise<DashboardPatient[]> {
  const [stored, appointments, conversations] = await Promise.all([
    dentalRepository.listPatients(clinicId),
    dentalRepository.listAppointments(clinicId),
    dentalRepository.listConversations(clinicId),
  ]);
  const now = Date.now();
  const cards = stored.map((patient) =>
    mapCorePatient(patient, appointments, conversations, now),
  );

  const storedKeys = new Set(stored.map((patient) => patient.phoneKey));
  for (const [key, person] of knownPeople(appointments, conversations)) {
    if (storedKeys.has(key)) continue;
    cards.push(
      buildPatientCard(
        {
          id: `${DERIVED_PREFIX}${key}`,
          name: person.name,
          phone: person.phone,
          phoneKey: key,
          birthDate: null,
          notes: null,
          source: person.source,
          // У собранной карточки нет своей даты создания: показываем самое
          // раннее, что о человеке известно.
          createdAt:
            appointments
              .filter((item) => phoneKey(item.patientPhone) === key)
              .map((item) => item.createdAt)
              .toSorted()[0] ?? new Date(now).toISOString(),
          derived: true,
        },
        appointments,
        conversations,
        now,
      ),
    );
  }

  return cards.toSorted((left, right) => left.name.localeCompare(right.name, "ru"));
}

/**
 * Находит сохранённую карточку, создавая её, если владелец правит собранную.
 *
 * Возвращает null, если такого человека клиника не знает вовсе — тогда правка
 * относится к карточке, которую кто-то уже удалил.
 */
export async function ensureStoredPatient(
  clinicId: string,
  patientId: string,
): Promise<Patient | null> {
  if (!isDerivedPatientId(patientId)) {
    return dentalRepository.getPatient(clinicId, patientId);
  }
  const key = patientId.slice(DERIVED_PREFIX.length);
  const existing = await dentalRepository.findPatientByPhone(clinicId, key);
  if (existing) return existing;

  const [appointments, conversations] = await Promise.all([
    dentalRepository.listAppointments(clinicId),
    dentalRepository.listConversations(clinicId),
  ]);
  const person = knownPeople(appointments, conversations).get(key);
  if (!person) return null;
  return dentalRepository.createPatient(
    clinicId,
    { name: person.name, phone: person.phone },
    person.source,
  );
}
