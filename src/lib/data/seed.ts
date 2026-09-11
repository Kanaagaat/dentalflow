import { isDialablePhone, phoneKey } from "@/lib/data/phone";
import type {
  AgentSettings,
  Appointment,
  AvailabilityRule,
  AvailabilityException,
  Clinic,
  Conversation,
  DentalService,
  Patient,
  PatientSource,
} from "@/lib/domain-types";

export const DEMO_CLINIC_ID = "clinic_demo";

function isoWithOffset(days: number, time: string): string {
  const date = new Date();
  date.setHours(12, 0, 0, 0);
  date.setDate(date.getDate() + days);
  const datePart = [
    date.getFullYear(),
    String(date.getMonth() + 1).padStart(2, "0"),
    String(date.getDate()).padStart(2, "0"),
  ].join("-");
  return `${datePart}T${time}:00+05:00`;
}

export interface SeedData {
  clinic: Clinic;
  services: DentalService[];
  availability: AvailabilityRule[];
  availabilityExceptions: AvailabilityException[];
  appointments: Appointment[];
  conversations: Conversation[];
  patients: Patient[];
  /** Справочник уже дополнен историей записей и диалогов в этом процессе. */
  patientsBackfilled?: boolean;
  agentSettings: AgentSettings;
}

export function createSeedData(): SeedData {
  const clinic: Clinic = {
    id: DEMO_CLINIC_ID,
    name: "Семейная стоматология",
    timezone: "Asia/Almaty",
    currency: "KZT",
    phone: "+7 700 000 00 00",
    address: "Адрес будет добавлен позже",
  };

  const services: DentalService[] = [
    {
      id: "service_therapy",
      clinicId: clinic.id,
      name: "Лечение кариеса",
      aliases: ["кариес", "пломба", "полечить зуб", "терапия"],
      description: "Терапевтическое лечение. Точная стоимость подтверждается после осмотра.",
      agentNotes: "Не обещать итоговую стоимость до осмотра. Предлагать запись на 60 минут.",
      priceType: "range",
      priceFrom: 18000,
      priceTo: 35000,
      durationMinutes: 60,
      isActive: true,
      referral: null,
    },
    {
      id: "service_consultation",
      clinicId: clinic.id,
      name: "Первичная консультация",
      aliases: ["консультация", "осмотр", "посмотреть зуб"],
      description: "Осмотр врача и обсуждение дальнейших шагов.",
      agentNotes: "Подходит, когда пациент не уверен, какая услуга нужна.",
      priceType: "fixed",
      priceFrom: 5000,
      priceTo: 5000,
      durationMinutes: 30,
      isActive: true,
      referral: null,
    },
    {
      id: "service_extraction",
      clinicId: clinic.id,
      name: "Удаление зуба",
      aliases: ["удалить зуб", "удаление", "вырвать зуб"],
      description: "Возможность и стоимость удаления определяются после осмотра.",
      agentNotes: "Не подтверждать возможность удаления без осмотра врача.",
      priceType: "after_exam",
      priceFrom: null,
      priceTo: null,
      durationMinutes: 60,
      isActive: true,
      referral: null,
    },
    {
      id: "service_braces",
      clinicId: clinic.id,
      name: "Брекеты",
      aliases: ["брекеты", "брекет", "ортодонт", "исправить прикус"],
      description: "Клиника пока не оказывает ортодонтические услуги.",
      agentNotes: "Использовать только утверждённый контакт из направления.",
      priceType: "after_exam",
      priceFrom: null,
      priceTo: null,
      durationMinutes: 30,
      isActive: false,
      referral: {
        serviceName: "Ортодонтия",
        specialistName: "Партнёр-ортодонт",
        phone: "+7 700 111 22 33",
        note: "Контакт и имя нужно заменить на реальные перед запуском.",
      },
    },
  ];

  const availability: AvailabilityRule[] = [1, 2, 3, 4, 5, 6].map((day) => ({
    id: `availability_${day}`,
    clinicId: clinic.id,
    dayOfWeek: day,
    enabled: day !== 6,
    startTime: "09:00",
    endTime: "18:00",
    breakStart: "13:00",
    breakEnd: "14:00",
    slotMinutes: 60,
  }));

  const appointments: Appointment[] = [
    {
      id: "appointment_1",
      clinicId: clinic.id,
      patientName: "Алия К.",
      patientPhone: "+7 700 214 12 48",
      serviceId: "service_therapy",
      startsAt: isoWithOffset(1, "10:00"),
      endsAt: isoWithOffset(1, "11:00"),
      status: "confirmed",
      source: "whatsapp",
      notes: "Первичное обращение из WhatsApp. Уточнить жалобу на приёме.",
      reminderSentAt: null,
      createdAt: new Date().toISOString(),
    },
    {
      id: "appointment_2",
      clinicId: clinic.id,
      patientName: "Рустам Н.",
      patientPhone: "+7 701 305 90 17",
      serviceId: "service_consultation",
      startsAt: isoWithOffset(1, "15:00"),
      endsAt: isoWithOffset(1, "15:30"),
      status: "confirmed",
      source: "admin",
      notes: "Повторный пациент. Подтвердить запись утром.",
      reminderSentAt: null,
      createdAt: new Date().toISOString(),
    },
  ];

  const conversations: Conversation[] = [
    {
      id: "conversation_1",
      clinicId: clinic.id,
      patientName: "Мадина",
      phoneMasked: "+7 702 118 44 21",
      status: "waiting_human",
      intent: "Сильная боль",
      unreadCount: 2,
      lastMessageAt: new Date(Date.now() - 4 * 60_000).toISOString(),
      handoffReason: "Сообщение о сильной боли — требуется человек",
      messages: [
        {
          id: "message_1",
          clinicId: clinic.id,
          conversationId: "conversation_1",
          role: "patient",
          body: "Очень сильно болит зуб и опухла щека, что делать?",
          createdAt: new Date(Date.now() - 5 * 60_000).toISOString(),
        },
        {
          id: "message_2",
          clinicId: clinic.id,
          conversationId: "conversation_1",
          role: "agent",
          body: "Я передаю сообщение администратору. Если состояние быстро ухудшается или есть угроза жизни, обратитесь за экстренной медицинской помощью.",
          createdAt: new Date(Date.now() - 4 * 60_000).toISOString(),
        },
      ],
    },
    {
      id: "conversation_2",
      clinicId: clinic.id,
      patientName: "Данияр",
      phoneMasked: "+7 705 442 18 03",
      status: "agent_active",
      intent: "Запись на лечение",
      unreadCount: 1,
      lastMessageAt: new Date(Date.now() - 18 * 60_000).toISOString(),
      handoffReason: null,
      messages: [
        {
          id: "message_3",
          clinicId: clinic.id,
          conversationId: "conversation_2",
          role: "patient",
          body: "Можно записаться на лечение кариеса на этой неделе?",
          createdAt: new Date(Date.now() - 18 * 60_000).toISOString(),
        },
      ],
    },
    {
      id: "conversation_3",
      clinicId: clinic.id,
      patientName: "Айгерим",
      phoneMasked: "+7 707 963 62 51",
      status: "resolved",
      intent: "Ортодонтия",
      unreadCount: 0,
      lastMessageAt: new Date(Date.now() - 2 * 60 * 60_000).toISOString(),
      handoffReason: null,
      messages: [
        {
          id: "message_4",
          clinicId: clinic.id,
          conversationId: "conversation_3",
          role: "patient",
          body: "Вы ставите брекеты?",
          createdAt: new Date(Date.now() - 2.1 * 60 * 60_000).toISOString(),
        },
        {
          id: "message_5",
          clinicId: clinic.id,
          conversationId: "conversation_3",
          role: "agent",
          body: "Мы занимаемся терапией и сейчас не устанавливаем брекеты. Могу дать контакт рекомендованного ортодонта: +7 700 111 22 33.",
          createdAt: new Date(Date.now() - 2 * 60 * 60_000).toISOString(),
        },
      ],
    },
  ];

  const agentSettings: AgentSettings = {
    clinicId: clinic.id,
    mode: "draft",
    language: "ru",
    greeting: "Здравствуйте! Я виртуальный администратор стоматологии. Помогу узнать об услугах и подобрать время записи.",
    tone: "warm",
    emergencyText:
      "Я передаю сообщение администратору. Если состояние быстро ухудшается или есть угроза жизни, обратитесь за экстренной медицинской помощью.",
    remindersEnabled: true,
    reminderLeadHours: 2,
  };

  const availabilityExceptions: AvailabilityException[] = [];

  return {
    clinic,
    services,
    availability,
    availabilityExceptions,
    appointments,
    conversations,
    patients: [
      ...derivePatientsFromHistory(clinic.id, appointments, conversations),
      // Одна карточка заведена руками: с этого случая владелец начинает, когда
      // пациент позвонил, а не написал.
      manualSeedPatient(clinic.id),
    ],
    agentSettings,
  };
}

/**
 * The client list is not a separate source of truth: everyone who booked or
 * wrote to the clinic is already a client. Used both by the seed and by the
 * repository, which backfills the directory for a pilot that is already running.
 */
export function derivePatientsFromHistory(
  clinicId: string,
  appointments: Appointment[],
  conversations: Conversation[],
): Patient[] {
  const byPhone = new Map<string, Patient>();
  const now = new Date().toISOString();

  function add(name: string, phone: string, source: PatientSource, patch?: Partial<Patient>) {
    if (!isDialablePhone(phone)) return;
    const key = phoneKey(phone);
    if (byPhone.has(key)) return;
    byPhone.set(key, {
      id: `patient_${byPhone.size + 1}`,
      clinicId,
      name,
      phone,
      phoneKey: key,
      birthDate: null,
      notes: null,
      source,
      createdAt: now,
      updatedAt: now,
      ...patch,
    });
  }

  for (const appointment of appointments) {
    add(
      appointment.patientName,
      appointment.patientPhone,
      appointment.source === "admin" ? "manual" : "whatsapp",
    );
  }
  for (const conversation of conversations) {
    add(conversation.patientName, conversation.phoneMasked, "whatsapp");
  }
  return [...byPhone.values()];
}

function manualSeedPatient(clinicId: string): Patient {
  const now = new Date().toISOString();
  return {
    id: "patient_manual_1",
    clinicId,
    name: "Гульнара Ж.",
    phone: "+7 708 777 10 05",
    phoneKey: phoneKey("+7 708 777 10 05"),
    birthDate: "1988-03-14",
    notes: "Постоянная пациентка, записывается по телефону. Просила звонить после 18:00.",
    source: "manual",
    createdAt: now,
    updatedAt: now,
  };
}
