import type {
  AgentMode,
  AgentSettings,
  AgentSettingsInput,
  Appointment,
  AvailabilityException,
  AvailabilityExceptionInput,
  AvailabilityRule,
  ConversationDetail,
  ConversationStatus,
  ConversationSummary,
  Overview,
  Schedule,
  Service,
  ServiceInput,
} from "@/lib/types"
import { getConfiguredAgentMode } from "@/lib/agent/agent-mode"

// Демо-хранилище в памяти процесса: заменяется на PostgreSQL вместе с
// Booking/Knowledge service. Данные сбрасываются при перезапуске сервера.

const bootTime = Date.now()

function minutesAgo(minutes: number): string {
  return new Date(bootTime - minutes * 60_000).toISOString()
}

function slot(
  dayOffset: number,
  time: string,
  durationMinutes: number
): { start: string; end: string } {
  const base = new Date(bootTime)
  base.setDate(base.getDate() + dayOffset)
  const [hours, minutes] = time.split(":").map(Number)
  base.setHours(hours, minutes, 0, 0)
  return {
    start: base.toISOString(),
    end: new Date(base.getTime() + durationMinutes * 60_000).toISOString(),
  }
}

function isoDate(dayOffset: number): string {
  const base = new Date(bootTime)
  base.setDate(base.getDate() + dayOffset)
  return base.toISOString().slice(0, 10)
}

let nextId = 1
function createId(prefix: string): string {
  nextId += 1
  return `${prefix}-${nextId}`
}

let services: Service[] = [
  {
    id: "svc-consultation",
    name: "Консультация стоматолога",
    description: "Осмотр, план лечения, ответы на вопросы пациента.",
    isActive: true,
    price: {
      type: "fixed",
      amount: 5000,
      minAmount: null,
      maxAmount: null,
      currency: "KZT",
    },
    durationMinutes: 30,
    referral: null,
    updatedAt: minutesAgo(60 * 24 * 12),
  },
  {
    id: "svc-hygiene",
    name: "Профессиональная гигиена полости рта",
    description: "Ультразвуковая чистка, Air Flow, полировка.",
    isActive: true,
    price: {
      type: "range",
      amount: null,
      minAmount: 18000,
      maxAmount: 25000,
      currency: "KZT",
    },
    durationMinutes: 60,
    referral: null,
    updatedAt: minutesAgo(60 * 24 * 9),
  },
  {
    id: "svc-caries",
    name: "Лечение кариеса",
    description: "Цена зависит от объема поражения, определяется на осмотре.",
    isActive: true,
    price: {
      type: "range",
      amount: null,
      minAmount: 25000,
      maxAmount: 45000,
      currency: "KZT",
    },
    durationMinutes: 60,
    referral: null,
    updatedAt: minutesAgo(60 * 24 * 4),
  },
  {
    id: "svc-extraction",
    name: "Удаление зуба (простое)",
    description: "Без сложного хирургического доступа.",
    isActive: true,
    price: {
      type: "fixed",
      amount: 20000,
      minAmount: null,
      maxAmount: null,
      currency: "KZT",
    },
    durationMinutes: 45,
    referral: null,
    updatedAt: minutesAgo(60 * 24 * 20),
  },
  {
    id: "svc-implant",
    name: "Имплантация",
    description: "Клиника не выполняет имплантацию.",
    isActive: false,
    price: {
      type: "range",
      amount: null,
      minAmount: null,
      maxAmount: null,
      currency: "KZT",
    },
    durationMinutes: 0,
    referral: {
      specialistName: "Клиника «Стом-Имплант», доктор Ахметов",
      phone: "+7 701 000 11 22",
      message:
        "Мы не устанавливаем импланты. Рекомендуем клинику «Стом-Имплант», телефон +7 701 000 11 22.",
    },
    updatedAt: minutesAgo(60 * 24 * 30),
  },
  {
    id: "svc-braces",
    name: "Брекеты и ортодонтия",
    description: "Клиника не ведет ортодонтических пациентов.",
    isActive: false,
    price: {
      type: "range",
      amount: null,
      minAmount: null,
      maxAmount: null,
      currency: "KZT",
    },
    durationMinutes: 0,
    referral: {
      specialistName: "Ортодонт Сауле Ким",
      phone: "+7 707 555 33 44",
      message:
        "Ортодонтию мы не ведем. Можем направить к ортодонту Сауле Ким, телефон +7 707 555 33 44.",
    },
    updatedAt: minutesAgo(60 * 24 * 30),
  },
]

let schedule: Schedule = {
  rules: [
    {
      weekday: 1,
      isWorkingDay: true,
      intervals: [{ start: "09:00", end: "18:00" }],
      breaks: [{ start: "13:00", end: "14:00" }],
    },
    {
      weekday: 2,
      isWorkingDay: true,
      intervals: [{ start: "09:00", end: "18:00" }],
      breaks: [{ start: "13:00", end: "14:00" }],
    },
    {
      weekday: 3,
      isWorkingDay: true,
      intervals: [{ start: "09:00", end: "18:00" }],
      breaks: [{ start: "13:00", end: "14:00" }],
    },
    {
      weekday: 4,
      isWorkingDay: true,
      intervals: [{ start: "09:00", end: "18:00" }],
      breaks: [{ start: "13:00", end: "14:00" }],
    },
    {
      weekday: 5,
      isWorkingDay: true,
      intervals: [{ start: "09:00", end: "17:00" }],
      breaks: [{ start: "13:00", end: "14:00" }],
    },
    {
      weekday: 6,
      isWorkingDay: true,
      intervals: [{ start: "10:00", end: "15:00" }],
      breaks: [],
    },
    {
      weekday: 7,
      isWorkingDay: false,
      intervals: [],
      breaks: [],
    },
  ],
  exceptions: [
    {
      id: "exc-1",
      date: isoDate(1),
      type: "time_block",
      range: { start: "15:00", end: "17:00" },
      reason: "Поставка материалов",
    },
    {
      id: "exc-2",
      date: isoDate(6),
      type: "day_off",
      range: null,
      reason: "Государственный праздник",
    },
  ],
}

let appointments: Appointment[] = [
  {
    id: "apt-1",
    patientName: "Айгуль Сериковна",
    patientPhone: "+7 701 234 56 78",
    serviceId: "svc-hygiene",
    serviceName: "Профессиональная гигиена полости рта",
    ...slot(0, "15:00", 60),
    status: "confirmed",
    source: "agent",
  },
  {
    id: "apt-2",
    patientName: "Данияр Ким",
    patientPhone: "+7 705 111 22 33",
    serviceId: "svc-caries",
    serviceName: "Лечение кариеса",
    ...slot(0, "16:30", 60),
    status: "confirmed",
    source: "agent",
  },
  {
    id: "apt-3",
    patientName: "Мария Ли",
    patientPhone: "+7 777 908 12 12",
    serviceId: "svc-consultation",
    serviceName: "Консультация стоматолога",
    ...slot(1, "09:30", 30),
    status: "pending",
    source: "manual",
  },
  {
    id: "apt-4",
    patientName: "Ерлан Абдиров",
    patientPhone: "+7 702 456 78 90",
    serviceId: "svc-extraction",
    serviceName: "Удаление зуба (простое)",
    ...slot(1, "11:00", 45),
    status: "confirmed",
    source: "agent",
  },
  {
    id: "apt-5",
    patientName: "Салтанат Ж.",
    patientPhone: "+7 747 321 65 987",
    serviceId: "svc-consultation",
    serviceName: "Консультация стоматолога",
    ...slot(2, "10:00", 30),
    status: "confirmed",
    source: "agent",
  },
]

let conversations: ConversationDetail[] = [
  {
    id: "conv-1",
    patientName: "Асель Нурлановна",
    patientPhone: "+7 701 555 44 33",
    status: "needs_human",
    handoffReason: "emergency",
    lastMessageAt: minutesAgo(12),
    lastMessagePreview: "Щека опухла со вчера, температура 38",
    waitingMinutes: 12,
    messages: [
      {
        id: "msg-1-1",
        sender: "patient",
        text: "Здравствуйте! Щека опухла со вчера, температура 38",
        sentAt: minutesAgo(14),
      },
      {
        id: "msg-1-2",
        sender: "agent",
        text: "Здравствуйте! Я не могу оценивать такие симптомы. Передаю ваше сообщение администратору клиники, с вами свяжутся в ближайшее время. Если состояние ухудшается, обратитесь в неотложную помощь.",
        sentAt: minutesAgo(13),
      },
      {
        id: "msg-1-3",
        sender: "system",
        text: "Автоматические ответы остановлены: сработало правило экстренной ситуации.",
        sentAt: minutesAgo(13),
      },
      {
        id: "msg-1-4",
        sender: "patient",
        text: "Хорошо, жду. Можно сегодня приехать?",
        sentAt: minutesAgo(12),
      },
    ],
  },
  {
    id: "conv-2",
    patientName: "Данияр Ким",
    patientPhone: "+7 705 111 22 33",
    status: "needs_human",
    handoffReason: "patient_request",
    lastMessageAt: minutesAgo(34),
    lastMessagePreview: "Можно поговорить с врачом, а не с ботом?",
    waitingMinutes: 34,
    messages: [
      {
        id: "msg-2-1",
        sender: "patient",
        text: "Сколько стоит лечение кариеса?",
        sentAt: minutesAgo(41),
      },
      {
        id: "msg-2-2",
        sender: "agent",
        text: "Лечение кариеса стоит от 25 000 до 45 000 ₸. Точную сумму врач назовет после осмотра, прием занимает около часа.",
        sentAt: minutesAgo(40),
      },
      {
        id: "msg-2-3",
        sender: "patient",
        text: "Можно поговорить с врачом, а не с ботом?",
        sentAt: minutesAgo(34),
      },
      {
        id: "msg-2-4",
        sender: "system",
        text: "Пациент попросил человека. Диалог передан администратору.",
        sentAt: minutesAgo(34),
      },
    ],
  },
  {
    id: "conv-3",
    patientName: "Марина Петрова",
    patientPhone: "+7 707 800 90 10",
    status: "needs_human",
    handoffReason: "low_confidence",
    lastMessageAt: minutesAgo(58),
    lastMessagePreview: "А по страховке от работодателя вы принимаете?",
    waitingMinutes: 58,
    messages: [
      {
        id: "msg-3-1",
        sender: "patient",
        text: "Добрый день! А по страховке от работодателя вы принимаете?",
        sentAt: minutesAgo(59),
      },
      {
        id: "msg-3-2",
        sender: "agent",
        text: "Я не нашел ответа на этот вопрос в утвержденных данных клиники. Передаю администратору, он ответит точно.",
        sentAt: minutesAgo(58),
      },
      {
        id: "msg-3-3",
        sender: "system",
        text: "Низкая уверенность ответа: вопрос вне базы знаний.",
        sentAt: minutesAgo(58),
      },
    ],
  },
  {
    id: "conv-4",
    patientName: "Ерлан Абдиров",
    patientPhone: "+7 702 456 78 90",
    status: "agent_active",
    handoffReason: null,
    lastMessageAt: minutesAgo(6),
    lastMessagePreview: "Давайте завтра в 11:00",
    waitingMinutes: null,
    messages: [
      {
        id: "msg-4-1",
        sender: "patient",
        text: "Здравствуйте, нужно удалить зуб. Когда есть время?",
        sentAt: minutesAgo(22),
      },
      {
        id: "msg-4-2",
        sender: "agent",
        text: "Здравствуйте! Простое удаление стоит 20 000 ₸, прием занимает 45 минут. Свободно: сегодня 17:00, завтра 11:00, завтра 14:30. Какое время подходит?",
        sentAt: minutesAgo(20),
      },
      {
        id: "msg-4-3",
        sender: "patient",
        text: "Давайте завтра в 11:00",
        sentAt: minutesAgo(6),
      },
      {
        id: "msg-4-4",
        sender: "agent",
        text: "Записал: удаление зуба, завтра в 11:00, 20 000 ₸. Подтверждаете?",
        sentAt: minutesAgo(5),
      },
    ],
  },
  {
    id: "conv-5",
    patientName: "Салтанат Ж.",
    patientPhone: "+7 747 321 65 98",
    status: "new",
    handoffReason: null,
    lastMessageAt: minutesAgo(3),
    lastMessagePreview: "Здравствуйте, вы делаете чистку зубов?",
    waitingMinutes: null,
    messages: [
      {
        id: "msg-5-1",
        sender: "patient",
        text: "Здравствуйте, вы делаете чистку зубов?",
        sentAt: minutesAgo(3),
      },
    ],
  },
  {
    id: "conv-6",
    patientName: "Тимур Сагинтаев",
    patientPhone: "+7 700 222 33 44",
    status: "human_active",
    handoffReason: "booking_conflict",
    lastMessageAt: minutesAgo(45),
    lastMessagePreview: "Здравствуйте, это администратор клиники. Сейчас проверю.",
    waitingMinutes: null,
    messages: [
      {
        id: "msg-6-1",
        sender: "patient",
        text: "Я записывался на пятницу, но мне не пришло подтверждение",
        sentAt: minutesAgo(70),
      },
      {
        id: "msg-6-2",
        sender: "system",
        text: "Конфликт записи: слот был занят другим пациентом.",
        sentAt: minutesAgo(69),
      },
      {
        id: "msg-6-3",
        sender: "staff",
        text: "Здравствуйте, это администратор клиники. Сейчас проверю.",
        sentAt: minutesAgo(45),
      },
    ],
  },
  {
    id: "conv-7",
    patientName: "Айгуль Сериковна",
    patientPhone: "+7 701 234 56 78",
    status: "resolved",
    handoffReason: null,
    lastMessageAt: minutesAgo(60 * 5),
    lastMessagePreview: "Спасибо, буду в 15:00",
    waitingMinutes: null,
    messages: [
      {
        id: "msg-7-1",
        sender: "patient",
        text: "Хочу записаться на чистку",
        sentAt: minutesAgo(60 * 6),
      },
      {
        id: "msg-7-2",
        sender: "agent",
        text: "Гигиена полости рта стоит от 18 000 до 25 000 ₸, занимает час. Свободно сегодня в 15:00 или завтра в 12:00.",
        sentAt: minutesAgo(60 * 6 - 2),
      },
      {
        id: "msg-7-3",
        sender: "patient",
        text: "Сегодня в 15:00",
        sentAt: minutesAgo(60 * 5 - 5),
      },
      {
        id: "msg-7-4",
        sender: "agent",
        text: "Записала вас на сегодня, 15:00, профессиональная гигиена. Ждем вас!",
        sentAt: minutesAgo(60 * 5 - 2),
      },
      {
        id: "msg-7-5",
        sender: "patient",
        text: "Спасибо, буду в 15:00",
        sentAt: minutesAgo(60 * 5),
      },
    ],
  },
  {
    id: "conv-8",
    patientName: "Нурлан Б.",
    patientPhone: "+7 708 654 32 10",
    status: "lost",
    handoffReason: "unresolved_timeout",
    lastMessageAt: minutesAgo(60 * 52),
    lastMessagePreview: "А сколько будет стоить коронка?",
    waitingMinutes: null,
    messages: [
      {
        id: "msg-8-1",
        sender: "patient",
        text: "А сколько будет стоить коронка?",
        sentAt: minutesAgo(60 * 52),
      },
      {
        id: "msg-8-2",
        sender: "system",
        text: "Ответ не отправлен более 48 часов: диалог отмечен как потерянный.",
        sentAt: minutesAgo(60 * 4),
      },
    ],
  },
]

function initialDashboardAgentMode(): AgentMode {
  const configured = getConfiguredAgentMode()
  if (configured === "automatic") return "auto"
  return configured ?? "draft"
}

let agentSettings: AgentSettings = {
  mode: initialDashboardAgentMode(),
  tone: "friendly",
  language: "ru",
  greetingText:
    "Здравствуйте! Это автоматический помощник стоматологии «DentalFlow». Отвечу на вопросы об услугах, ценах и свободном времени. Если нужен человек — просто напишите об этом.",
  emergencyText:
    "Если у вас сильная боль, отек или высокая температура, не ждите ответа в переписке: позвоните в клинику по номеру +7 727 000 00 00 или обратитесь в неотложную помощь. Я передаю ваш диалог администратору.",
  updatedAt: minutesAgo(60 * 24 * 3),
}

function toSummary(conversation: ConversationDetail): ConversationSummary {
  const { messages: _messages, ...summary } = conversation
  return summary
}

export function getOverview(): Overview {
  const now = new Date(bootTime).toISOString()
  const handoffQueue = conversations
    .filter((item) => item.status === "needs_human")
    .sort((a, b) => (b.waitingMinutes ?? 0) - (a.waitingMinutes ?? 0))
    .map(toSummary)
  const newConversations = conversations
    .filter((item) => item.status === "new")
    .map(toSummary)

  return {
    newConversationsCount: newConversations.length,
    lostConversationsCount: conversations.filter((item) => item.status === "lost")
      .length,
    handoffQueueCount: handoffQueue.length,
    upcomingAppointments: appointments
      .filter((item) => item.status !== "cancelled" && item.start >= now)
      .sort((a, b) => a.start.localeCompare(b.start))
      .slice(0, 5),
    handoffQueue,
    newConversations,
  }
}

export function listServices(): Service[] {
  return services
}

export function createService(input: ServiceInput): Service {
  const service: Service = {
    ...input,
    id: createId("svc"),
    updatedAt: new Date().toISOString(),
  }
  services = [...services, service]
  return service
}

export function updateService(
  id: string,
  patch: Partial<ServiceInput>
): Service | null {
  const existing = services.find((item) => item.id === id)
  if (!existing) return null

  const updated: Service = {
    ...existing,
    ...patch,
    updatedAt: new Date().toISOString(),
  }
  services = services.map((item) => (item.id === id ? updated : item))
  return updated
}

export function getSchedule(): Schedule {
  return schedule
}

export function updateScheduleRules(rules: AvailabilityRule[]): Schedule {
  schedule = { ...schedule, rules }
  return schedule
}

export function addException(
  input: AvailabilityExceptionInput
): AvailabilityException {
  const exception: AvailabilityException = { ...input, id: createId("exc") }
  schedule = {
    ...schedule,
    exceptions: [...schedule.exceptions, exception].sort((a, b) =>
      a.date.localeCompare(b.date)
    ),
  }
  return exception
}

export function deleteException(id: string): boolean {
  const exists = schedule.exceptions.some((item) => item.id === id)
  if (!exists) return false

  schedule = {
    ...schedule,
    exceptions: schedule.exceptions.filter((item) => item.id !== id),
  }
  return true
}

export function listConversations(filters: {
  status?: ConversationStatus | "all"
  query?: string
}): ConversationSummary[] {
  const query = filters.query?.trim().toLowerCase() ?? ""

  return conversations
    .filter((item) =>
      !filters.status || filters.status === "all"
        ? true
        : item.status === filters.status
    )
    .filter((item) =>
      query
        ? item.patientName.toLowerCase().includes(query) ||
          item.patientPhone.replace(/\s/g, "").includes(query.replace(/\s/g, ""))
        : true
    )
    .sort((a, b) => b.lastMessageAt.localeCompare(a.lastMessageAt))
    .map(toSummary)
}

export function getConversation(id: string): ConversationDetail | null {
  return conversations.find((item) => item.id === id) ?? null
}

function setConversationStatus(
  id: string,
  status: ConversationStatus,
  systemMessage: string
): ConversationDetail | null {
  const existing = conversations.find((item) => item.id === id)
  if (!existing) return null

  const updated: ConversationDetail = {
    ...existing,
    status,
    waitingMinutes: null,
    handoffReason: status === "human_active" ? existing.handoffReason : null,
    messages: [
      ...existing.messages,
      {
        id: createId("msg"),
        sender: "system",
        text: systemMessage,
        sentAt: new Date().toISOString(),
      },
    ],
  }
  conversations = conversations.map((item) => (item.id === id ? updated : item))
  return updated
}

export function takeConversation(id: string): ConversationDetail | null {
  return setConversationStatus(
    id,
    "human_active",
    "Администратор взял диалог. Автоматические ответы остановлены."
  )
}

export function releaseConversation(id: string): ConversationDetail | null {
  return setConversationStatus(
    id,
    "agent_active",
    "Диалог возвращен агенту. Автоматические ответы включены."
  )
}

export function getAgentSettings(): AgentSettings {
  return agentSettings
}

export function updateAgentSettings(input: AgentSettingsInput): AgentSettings {
  agentSettings = { ...input, updatedAt: new Date().toISOString() }
  return agentSettings
}
