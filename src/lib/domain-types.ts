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
  type: "vacation" | "day_off" | "time_block";
  startDate: string;
  endDate: string;
  startTime?: string | null;
  endTime?: string | null;
  reason: string;
}

export type PatientSource = "manual" | "whatsapp" | "simulator";

/**
 * A client of the clinic. Created by the owner in the admin panel or opened
 * automatically the first time a person writes or books through the agent.
 */
export interface Patient {
  id: string;
  clinicId: string;
  name: string;
  /** Display format, e.g. `+7 700 123 45 67`. */
  phone: string;
  /** Digits only. Unique per clinic: this is what deduplicates a client. */
  phoneKey: string;
  birthDate: string | null;
  /** Internal note of the administrator. Never sent to the patient. */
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
  notes?: string | null;
  reminderSentAt?: string | null;
  createdAt: string;
}

/**
 * Что случилось с исходящим сообщением. Молчание номера почти всегда одно из
 * двух: Meta отклонила отправку или агент работает в режиме черновиков — и то,
 * и другое должно быть видно прямо в диалоге, а не только в логах.
 */
export type MessageDeliveryStatus = "sent" | "failed" | "draft";

export interface Message {
  id: string;
  clinicId: string;
  conversationId: string;
  role: "patient" | "agent" | "staff";
  body: string;
  createdAt: string;
  externalId?: string;
  /** Только для исходящих. У симулятора и демо-данных не заполняется. */
  deliveryStatus?: MessageDeliveryStatus;
  /** Причина по-русски, если сообщение не ушло. */
  deliveryError?: string | null;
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
}

export interface AgentReply {
  text: string;
  mode: "ai" | "safe_fallback";
  intent: string;
  handoff: boolean;
  slots?: AvailableSlot[];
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
  availability: AvailabilityRule[];
  appointments: Appointment[];
  conversations: Conversation[];
  agentSettings: AgentSettings;
}
