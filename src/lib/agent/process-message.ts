import type { ModelMessage } from "ai";
import {
  ASK_FOR_TEXT,
  PASS_TO_ADMIN,
  isAttachmentBody,
  type PatientAttachment,
} from "@/lib/agent/attachments";
import { createDentalAgent } from "@/lib/agent/dental-agent";
import { isReturnToAgentNotice } from "@/lib/agent/handover";
import {
  assessDentalMessageScope,
  type DentalMessageScope,
} from "@/lib/agent/domain-guard";
import { getAIModelStatus, isAIModelConfigured } from "@/lib/agent/model-provider";
import { recordAIUsage } from "@/lib/platform/ai-usage";
import {
  assessPromptInjection,
  containsProtectedPromptMaterial,
} from "@/lib/agent/prompt-injection";
import { assessIncomingMessage } from "@/lib/security/guard";
import { guardAgentOutput } from "@/lib/security/output-guard";
import type { GuardAction } from "@/lib/security/types";
import {
  describePastThisWeekNote,
  describeSlotRequest,
  findSlotProposedInText,
  isAppointmentCancelIntent,
  isAppointmentRescheduleIntent,
  isBookingCancellation,
  isBookingHesitation,
  isExplicitBookingConfirmation,
  parseSlotDatePreference,
  parseSlotTimePreference,
  selectOfferedSlot,
} from "@/lib/agent/booking-dialog";
import { reschedulePatientAppointment } from "@/lib/booking/appointment-changes";
import {
  formatSlotLabel,
  isKazakhMessage,
  resolveTemplateLanguage,
  type ReplyLanguage,
} from "@/lib/agent/language";
import { normalizePatientMessage } from "@/lib/agent/message-normalizer";
import { usableName } from "@/lib/agent/patient-context";
import { findConsultationService, matchServiceByText } from "@/lib/agent/service-match";
import { formatPatientFacingText } from "@/lib/agent/response-text";
import { createSafeFallbackReply } from "@/lib/agent/safe-fallback";
import { assessHandoffNeed } from "@/lib/agent/triage";
import { detailLine, emojiPrefix, emojiSuffix, optionList } from "@/lib/agent/emoji";
import {
  listAvailableSlots,
  listSlotsNearTime,
  nearMinuteOf,
  type SlotSearchOptions,
} from "@/lib/booking/slots";
import { slotLabelWithStaff } from "@/lib/staff/roster";
import { dentalRepository } from "@/lib/data/repository";
import { scheduleAppointmentReminder } from "@/lib/reminders/queue";
import type {
  AgentSettings,
  AgentReply,
  AvailableSlot,
  BookingDraft,
  Conversation,
  DentalService,
  Message,
} from "@/lib/domain-types";

interface ProcessMessageInput {
  clinicId: string;
  conversationId: string;
  patientName: string;
  patientPhone: string;
  message: string;
  externalId?: string;
  /** Голосовое, фото или файл: `message` тогда — подпись для переписки. */
  attachment?: PatientAttachment;
  /** Effective transport mode; paused must prevent booking and LLM side effects. */
  runtimeMode?: AgentSettings["mode"];
}

const ATTACHMENT_INTENT: Record<PatientAttachment, string> = {
  audio: "Голосовое сообщение",
  image: "Фото от пациента",
  video: "Видео от пациента",
  document: "Документ от пациента",
  location: "Геолокация от пациента",
  contacts: "Контакт от пациента",
};

/**
 * Ответ на вложение.
 *
 * Первый раз агент просит написать текстом — так вопрос решится сразу. Если
 * пациент снова присылает голосовое, ему так удобнее или иначе он не может, и
 * тогда смотреть сообщение должен человек.
 */
function createAttachmentReply(
  attachment: PatientAttachment,
  conversation: Conversation,
  language: ReplyLanguage,
): AgentReply {
  const previousPatientMessage = conversation.messages
    .slice(0, -1)
    .toReversed()
    .find((message) => message.role === "patient");
  const repeated = Boolean(previousPatientMessage && isAttachmentBody(previousPatientMessage.body));
  return {
    text: (repeated ? PASS_TO_ADMIN : ASK_FOR_TEXT)[language],
    mode: "safe_fallback",
    intent: ATTACHMENT_INTENT[attachment],
    handoff: repeated,
  };
}

function createPromptInjectionReply(language: ReplyLanguage): AgentReply {
  return {
    text: language === "en"
      ? "I can only help with the clinic's services, prices, and appointments. I'm passing this request to the administrator."
      : "Я могу помочь только с услугами, ценами и записью в клинику. Этот запрос передаю администратору.",
    mode: "safe_fallback",
    intent: "Попытка изменения инструкций агента",
    handoff: true,
  };
}

const HANDOFF_ACKNOWLEDGEMENT: Record<"ru" | "en", string> = {
  ru: "Сообщение получено и добавлено в диалог. Вам ответит администратор.",
  en: "Your message has been received and added to the chat. The administrator will reply to you.",
};

function createAlreadyHandedOffReply(language: ReplyLanguage): AgentReply {
  return {
    text: HANDOFF_ACKNOWLEDGEMENT[language === "en" ? "en" : "ru"],
    mode: "safe_fallback",
    intent: "Диалог уже передан администратору",
    handoff: true,
  };
}

/**
 * Агент молчит: отвечает человек.
 *
 * Пока диалог у администратора, любая реплика агента приходит пациенту вторым
 * ответом на то же сообщение — и часто противоречит первому. Молчание здесь
 * и есть правильный ответ: сообщение пациента уже лежит в диалоге, его видит
 * тот, кто ведёт разговор.
 */
function createSilentReply(intent: string, silentReason: string): AgentReply {
  return { text: "", mode: "safe_fallback", intent, handoff: true, silent: true, silentReason };
}

const COURTESY_WORDS = new Set([
  "спасибо", "спс", "большое", "огромное", "вам", "благодарю", "благодарим",
  "ок", "окей", "хорошо", "понятно", "понял", "поняла", "ясно", "отлично", "супер",
  "ладно", "договорились", "всего", "доброго", "хорошего", "дня", "до", "свидания",
  "рахмет", "көп", "коп", "сізге", "сизге", "жақсы", "жаксы", "түсіндім", "тусиндим",
  "thanks", "thank", "you", "thx", "ok", "okay", "great", "got", "it", "bye",
]);
const THANKS_WORDS = new Set(["спасибо", "спс", "благодарю", "благодарим", "рахмет", "thanks", "thank", "thx"]);
const CONSENT_WORDS = new Set(["ок", "окей", "хорошо", "ладно", "жақсы", "жаксы", "ok", "okay"]);

/**
 * Сообщение, на которое отвечать не нужно: «спасибо», «рахмет», «👍».
 *
 * С октября каждое исходящее сообщение WhatsApp клинике платное (~8 ₸), а
 * агент отвечал на каждое «спасибо» вежливым «пожалуйста» — тем же тарифом,
 * что и запись. Молчание здесь безопасно, только когда пациент ни на что не
 * соглашается: «хорошо» или «👍» в ответ на вопрос агента — это согласие, и
 * на него агент отвечает как обычно.
 */
export function isCourtesyOnly(message: string, previousAgentText: string | null): boolean {
  const raw = message.trim();
  if (!raw) return false;
  const askedQuestion = Boolean(previousAgentText?.trim().endsWith("?"));
  if (/^[\p{Extended_Pictographic}\p{Emoji_Modifier}\u200d\ufe0f\s]+$/u.test(raw)) {
    return !askedQuestion;
  }
  const tokens = raw
    .toLowerCase()
    .replaceAll("ё", "е")
    .replace(/[^\p{L}\s]/gu, " ")
    .split(/\s+/u)
    .filter(Boolean);
  if (tokens.length === 0 || tokens.length > 8) return false;
  if (!tokens.every((token) => COURTESY_WORDS.has(token))) return false;
  if (!tokens.some((token) => THANKS_WORDS.has(token))) return false;
  return !(askedQuestion && tokens.some((token) => CONSENT_WORDS.has(token)));
}

const NO_MORE_QUESTIONS_WORDS = new Set([
  "нет", "неа", "нету", "вопросов", "вопроса", "больше", "все", "пока", "ничего",
  "жоқ", "жок", "сұрақ", "сурак", "сұрағым", "сурагым",
  "no", "nope", "none", "more", "questions", "that", "s", "all",
]);
const DECLINE_WORDS = new Set(["нет", "неа", "нету", "жоқ", "жок", "no", "nope", "none"]);

/**
 * «Нет, спасибо» в ответ на сообщение о возврате диалога ассистенту.
 *
 * Возвращая диалог, администратор пишет «Если у вас больше нет вопросов,
 * передаю диалог ассистенту». Самый частый ответ — «нет, спасибо», и агент
 * отвечал бы на него ещё одним платным «Обращайтесь!». Узнаётся только
 * короткий отказ сразу после этого сообщения: новый вопрос агент видит как
 * обычно.
 */
export function isNoMoreQuestionsAfterHandover(
  message: string,
  previousText: string | null,
): boolean {
  if (!previousText || !isReturnToAgentNotice(previousText)) return false;
  const tokens = message
    .toLowerCase()
    .replaceAll("ё", "е")
    .replace(/[^\p{L}\s]/gu, " ")
    .split(/\s+/u)
    .filter(Boolean);
  if (tokens.length === 0 || tokens.length > 6) return false;
  if (!tokens.every((token) => COURTESY_WORDS.has(token) || NO_MORE_QUESTIONS_WORDS.has(token))) {
    return false;
  }
  return tokens.some((token) => DECLINE_WORDS.has(token) || THANKS_WORDS.has(token));
}

/**
 * Пациенту уже сказали, что ответит администратор.
 *
 * Диалог попадает в ожидание человека вместе с ответом агента — «Подключаю
 * администратора», «Передаю вопрос администратору», экстренный текст. Раньше
 * на следующее сообщение агент добавлял ещё «Сообщение получено…», то есть
 * платное сообщение с тем же смыслом. Теперь подтверждение уходит, только если
 * последним пациенту писал не агент.
 */
function alreadyAcknowledged(conversation: Conversation): boolean {
  const previous = conversation.messages
    .slice(0, -1)
    .toReversed()
    .find((message) => message.role !== "patient");
  return previous?.role === "agent";
}

function resolveReplyLanguage(
  message: string,
  conversation: Conversation,
  configured: "ru" | "kk" | "ru_kk" | "en",
): ReplyLanguage {
  if (configured !== "ru_kk") return configured;
  if (isKazakhMessage(message)) return "kk";

  const previousPatientMessage = conversation.messages
    .slice(0, -1)
    .toReversed()
    .find((item) => item.role === "patient");
  return previousPatientMessage && isKazakhMessage(previousPatientMessage.body) ? "kk" : "ru";
}

function createDomainGuardReply(
  scope: Exclude<DentalMessageScope, "allow">,
  language: ReplyLanguage,
): AgentReply {
  if (scope === "clarify_schedule") {
    const text = {
      ru: "Вы хотите узнать график работы на завтра или посмотреть свободное время для записи?",
      kk: "Ертеңгі жұмыс кестесін білгіңіз келе ме, әлде қабылдауға бос уақытты қарап берейін бе?",
      en: "Would you like tomorrow's opening hours or the available appointment times?",
    }[language];
    return {
      text,
      mode: "safe_fallback",
      intent: "Уточнение запроса на завтра",
      handoff: false,
    };
  }

  const text = {
    ru: "Я могу помочь только с вопросами о клинике: услугах, ценах и записи на приём.",
    kk: "Мен тек клиникаға қатысты сұрақтарға көмектесемін: қызметтер, бағалар және қабылдауға жазылу.",
    en: "I can only help with clinic services, prices, and appointments.",
  }[language];
  return {
    text,
    mode: "safe_fallback",
    intent: "Запрос вне тематики клиники",
    handoff: false,
  };
}

/**
 * Сколько переписки видит модель.
 *
 * Десяти сообщений хватало ровно на один заход «вопрос — ответ — уточнение», и
 * пациент, вернувшийся через неделю, начинал с чистого листа. Ограничение всё
 * равно нужно — история в базе не кончается, — но считать его правильнее не
 * только в репликах: одно сообщение может быть на две тысячи символов.
 */
const HISTORY_MESSAGE_LIMIT = 24;
const HISTORY_CHARACTER_BUDGET = 8_000;
const HISTORY_SESSION_GAP_MS = 8 * 60 * 60_000;

export function recentHistory(messages: Message[]): Message[] {
  const selected: Message[] = [];
  let budget = HISTORY_CHARACTER_BUDGET;
  let newerMessageAt: number | null = null;
  for (const message of messages.slice(-HISTORY_MESSAGE_LIMIT).toReversed()) {
    const messageAt = Date.parse(message.createdAt);
    if (
      newerMessageAt !== null &&
      Number.isFinite(messageAt) &&
      newerMessageAt - messageAt > HISTORY_SESSION_GAP_MS
    ) {
      break;
    }
    budget -= message.body.length;
    // Последнее сообщение остаётся всегда: это то, на что агент отвечает.
    if (budget < 0 && selected.length > 0) break;
    selected.push(message);
    if (Number.isFinite(messageAt)) newerMessageAt = messageAt;
  }
  return selected.toReversed();
}

async function toSafeModelMessages(messages: Message[], clinicId: string): Promise<ModelMessage[]> {
  const serviceVocabulary = (await dentalRepository.listServices(clinicId))
    .flatMap((service) => [service.name, ...service.aliases]);
  return recentHistory(messages).map((message): ModelMessage => {
    if (message.role === "patient") {
      const normalized = normalizePatientMessage(message.body, serviceVocabulary);
      const originalAssessment = assessPromptInjection(message.body);
      const assessment = originalAssessment.action === "block"
        ? originalAssessment
        : assessPromptInjection(normalized.canonical);
      return {
        role: "user",
        content:
          assessment.action === "block"
            ? "[Сообщение скрыто автоматической проверкой безопасности]"
            : normalized.corrections.length
              ? `${message.body.slice(0, 1_000)}\n[Нормализованный текст для распознавания намерения: ${normalized.canonical.slice(0, 1_000)}]`
              : message.body.slice(0, 2_000),
      };
    }
    return {
      role: "assistant",
      content:
        message.role === "staff"
          ? `[Сообщение сотрудника клиники] ${message.body.slice(0, 2_000)}`
          : message.body.slice(0, 2_000),
    };
  });
}

const BOOKING_DRAFT_TTL_MS = 2 * 60 * 60_000;

/** Сколько прошлых реплик пациента видит проверка на инъекции. */
const GUARD_HISTORY_LIMIT = 8;

/**
 * Вопрос о чём-то другом, где слово «запис*» упомянуто мимоходом — «а сколько
 * длится процедура и нужно ли сначала записываться на консультацию?». Такое
 * сообщение должен увидеть LLM, а не детерминированный движок, который умеет
 * только назвать цену, показать слоты или попросить уточнить услугу — на
 * произвольный вопрос он ответить не может.
 */
const INFO_QUESTION_ABOUT_BOOKING =
  /(?:сколько(?:\s+(?:времени|длится|займет|займёт))?|как\s+долго|как\s+часто|нужно\s+ли|надо\s+ли|стоит\s+ли|неше\s+уакыт|канша\s+уакыт|қажет\s+пе|керек\s+пе|how\s+long|how\s+much\s+time|do\s+i\s+need\s+to|is\s+it\s+necessary)/u;

export function isBookingRequest(message: string): boolean {
  if (isAppointmentCancelIntent(message) || isAppointmentRescheduleIntent(message)) return false;
  const normalized = normalizePatientMessage(message).canonical;
  const mentionsBooking =
    // «Запишите меня…» — самая частая форма просьбы, и в ней «запиш», а не
    // «запис»: без второго корня она уходила мимо детерминированной записи.
    /(?:запис\p{L}*|запиш\p{L}*|свободн\p{L}*\s+врем\p{L}*|жазыл\p{L}*|book\p{L}*|appointment\p{L}*)/u.test(normalized);
  if (!mentionsBooking) return false;
  if (normalized.includes("?") && INFO_QUESTION_ABOUT_BOOKING.test(normalized)) return false;
  return true;
}

async function isGenericBookingRequest(clinicId: string, message: string): Promise<boolean> {
  if (!isBookingRequest(message)) return false;
  const services = await dentalRepository.listServices(clinicId);
  return !matchServiceByText(message, services);
}

function slotList(slots: AvailableSlot[], tone: AgentSettings["tone"]): string {
  return optionList(tone, slots.map((slot) => slot.label));
}

/**
 * Карточка записи: дата, пациент, услуга, врач — каждый пункт своей строкой.
 * Склеенное через тире «сб, 12 сент., 11:00 — Иван Петров, терапевт —
 * «Кариес»» пациент на телефоне не может разобрать: где время, где врач, а
 * где услуга.
 */
const CARD_LABELS: Record<
  ReplyLanguage,
  { when: string; patient: string; service: string; staff: string; number: string }
> = {
  ru: { when: "Дата и время", patient: "Пациент", service: "Услуга", staff: "Врач", number: "Номер записи" },
  kk: { when: "Уақыты", patient: "Пациент", service: "Қызмет", staff: "Дәрігер", number: "Жазба нөмірі" },
  en: { when: "Date and time", patient: "Patient", service: "Service", staff: "Doctor", number: "Booking number" },
};

function appointmentCard(
  tone: AgentSettings["tone"],
  language: ReplyLanguage,
  card: {
    when: string;
    patient?: string | null;
    service: string;
    staff?: string | null;
    number?: string;
  },
): string {
  const patient = usableName(card.patient);
  const labels = CARD_LABELS[language];
  return [
    detailLine(tone, "slots", labels.when, card.when),
    patient ? detailLine(tone, "patient", labels.patient, patient) : "",
    detailLine(tone, "services", labels.service, card.service),
    card.staff ? detailLine(tone, "staff", labels.staff, card.staff) : "",
    card.number
      ? `${emojiPrefix(tone, "number")}${labels.number}: ${card.number}`
      : "",
  ]
    .filter(Boolean)
    .join("\n");
}

function dateKeyInTimeZone(value: string, timeZone: string): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date(value));
  const fields = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return `${fields.year}-${fields.month}-${fields.day}`;
}

async function findActiveService(clinicId: string, serviceId: string): Promise<DentalService | undefined> {
  return (await dentalRepository.listServices(clinicId))
    .find((service) => service.id === serviceId && service.isActive);
}

async function searchServiceSlots(
  input: ProcessMessageInput,
  service: DentalService,
  language: ReplyLanguage,
  search: {
    fromDate?: string;
    options?: SlotSearchOptions;
    /** Искать ближайшее к этой минуте дня, а не самое раннее. */
    nearMinute?: number;
  } = {},
): Promise<AvailableSlot[]> {
  const [clinic, staff] = await Promise.all([
    dentalRepository.getClinic(input.clinicId),
    dentalRepository.listStaff(input.clinicId),
  ]);
  const providers = staff.filter((item) => item.isActive).length;
  const options = { ...search.options, serviceId: service.id };
  const found =
    search.nearMinute !== undefined
      ? await listSlotsNearTime(
          input.clinicId,
          service.durationMinutes,
          5,
          search.fromDate,
          search.nearMinute,
          options,
        )
      : await listAvailableSlots(input.clinicId, service.durationMinutes, 5, search.fromDate, options);
  return found.map((slot) => ({
    ...slot,
    label: slotLabelWithStaff(
      formatSlotLabel(slot.startsAt, clinic.timezone, language),
      slot.staffName,
      providers,
    ),
  }));
}

async function refreshedSlotsReply(
  input: ProcessMessageInput,
  service: DentalService,
  text: string,
  language: ReplyLanguage,
  /** Перенос не должен превращаться в новую запись из-за обновления слотов. */
  rescheduleAppointmentId: string | null = null,
  search: {
    fromDate?: string;
    options?: SlotSearchOptions;
    emptyText?: string;
    handoffWhenEmpty?: boolean;
    /** Слоты уже найдены вызывающим кодом — повторный поиск не нужен. */
    slots?: AvailableSlot[];
  } = {},
): Promise<AgentReply> {
  const slots = search.slots ?? await searchServiceSlots(input, service, language, {
    fromDate: search.fromDate,
    options: search.options,
  });
  if (slots.length > 0) {
    await dentalRepository.setBookingDraft(input.clinicId, input.conversationId, {
      serviceId: service.id,
      offeredSlots: slots,
      selectedStartsAt: null,
      rescheduleAppointmentId,
    });
  }
  const { tone } = await dentalRepository.getAgentSettings(input.clinicId);
  const handoff = slots.length === 0 && (search.handoffWhenEmpty ?? true);
  return {
    text: slots.length
      ? `${emojiPrefix(tone, "slots")}${text}\n${slotList(slots, tone)}\n\n${
          {
            ru: "Напишите номер подходящего варианта.",
            kk: "Сәйкес нұсқаның нөмірін жазыңыз.",
            en: "Reply with the number of the option that suits you.",
          }[language]
        }`
      : search.emptyText ?? {
        ru: "Свободных интервалов не найдено. Передаю запрос администратору.",
        kk: "Бос уақыт табылмады. Сұрауды әкімшіге жіберемін.",
        en: "No free times were found. I'm passing your request to the administrator.",
      }[language],
    mode: "safe_fallback",
    intent: `Запись: ${service.name}`,
    handoff,
    slots,
  };
}

/**
 * Подтверждённый перенос.
 *
 * Отдельная ветка, а не «отменить и создать заново»: у пациента остаётся тот же
 * номер записи, а в календаре клиники не копится по отменённой строке на каждый
 * перенос. Занятость нового времени проверяет то же расписание, что и при
 * обычной записи.
 */
async function confirmRescheduledAppointment(
  input: ProcessMessageInput,
  service: DentalService,
  startsAt: string,
  language: ReplyLanguage,
  staffId: string | null,
  appointmentId: string,
): Promise<AgentReply> {
  const moved = await reschedulePatientAppointment({
    clinicId: input.clinicId,
    patientPhone: input.patientPhone,
    appointmentId,
    startsAt,
    staffId,
    language,
  });

  if (!moved.ok) {
    return await refreshedSlotsReply(
      input,
      service,
      {
        ru: `Не получилось перенести на это время: ${moved.reason}. Вот актуальные варианты:`,
        kk: `Бұл уақытқа ауыстыра алмадым: ${moved.reason}. Қазіргі бос уақыттар:`,
        // Причина отказа сформулирована по-русски — английскому пациенту она не нужна.
        en: "I couldn't move the appointment to that time. Here are the current options:",
      }[language],
      language,
      appointmentId,
    );
  }

  await dentalRepository.clearBookingDraft(input.clinicId, input.conversationId);
  const { tone } = await dentalRepository.getAgentSettings(input.clinicId);
  const card = appointmentCard(tone, language, {
    when: moved.appointment.label,
    patient: input.patientName,
    service: moved.appointment.serviceName,
    staff: moved.appointment.staffName,
  });
  return {
    text: {
      ru: `${emojiPrefix(tone, "rescheduled")}Запись перенесена!\n\n${card}\n\nПрежнее время освободилось.`,
      kk: `${emojiPrefix(tone, "rescheduled")}Жазба ауыстырылды!\n\n${card}\n\nАлдыңғы уақыт босады.`,
      en: `${emojiPrefix(tone, "rescheduled")}Your appointment has been moved!\n\n${card}\n\nThe previous time is now free.`,
    }[language],
    mode: "safe_fallback",
    intent: `Запись перенесена: ${moved.appointment.serviceName}`,
    handoff: false,
  };
}

/**
 * Пациент назвал в сообщении чужое имя или телефон — «запишите Аню на
 * 5 777…».
 *
 * Запись всё равно уходит на профиль WhatsApp-отправителя (см.
 * `rejectIdentityArguments`): личность и права не приходят от модели. Но
 * молча отбрасывать названные данные тоже нельзя — пациент должен узнать,
 * что записать удалось только его самого, а не человека, которого он назвал.
 */
const PHONE_LIKE_PATTERN = /(?:\+?\d[\d\s().-]{7,}\d)/u;
const NAME_INTRODUCTION_PATTERN =
  /(?:меня\s+зовут|моё\s+имя|мое\s+имя|запишите\s+(?:на\s+)?имя|атым|менің\s+атым|my\s+name\s+is|under\s+the\s+name|call\s+me)/iu;

function mentionsOtherIdentity(message: string): boolean {
  const digitCount = (message.match(/\d/gu) ?? []).length;
  return (digitCount >= 9 && PHONE_LIKE_PATTERN.test(message)) || NAME_INTRODUCTION_PATTERN.test(message);
}

async function createConfirmedAppointment(
  input: ProcessMessageInput,
  service: DentalService,
  startsAt: string,
  language: ReplyLanguage,
  /** Врач из выбранного слота: пациент выбирал время вместе с ним. */
  staffId: string | null,
  /** Заполнено — пациент переносит уже существующую запись. */
  rescheduleAppointmentId: string | null = null,
): Promise<AgentReply> {
  if (rescheduleAppointmentId) {
    return await confirmRescheduledAppointment(
      input,
      service,
      startsAt,
      language,
      staffId,
      rescheduleAppointmentId,
    );
  }
  const clinic = await dentalRepository.getClinic(input.clinicId);
  const selectedDate = dateKeyInTimeZone(startsAt, clinic.timezone);
  const available = (await listAvailableSlots(
    input.clinicId,
    service.durationMinutes,
    60,
    selectedDate,
    { serviceId: service.id, staffId },
  )).find((slot) => slot.startsAt === startsAt);

  if (!available) {
    return await refreshedSlotsReply(
      input,
      service,
      {
        ru: "Это время уже недоступно. Вот актуальные свободные интервалы:",
        kk: "Бұл уақыт енді бос емес. Қазіргі бос уақыттар:",
        en: "That time is no longer available. Here are the current free times:",
      }[language],
      language,
    );
  }

  try {
    const appointment = await dentalRepository.createAppointment(input.clinicId, {
      patientName: input.patientName,
      patientPhone: input.patientPhone,
      serviceId: service.id,
      startsAt: available.startsAt,
      endsAt: available.endsAt,
      // Врача берём из свободного слота: расписание уже проверило, что он
      // принимает в это время и оказывает эту услугу.
      staffId: available.staffId ?? null,
      source: input.externalId ? "whatsapp" : "simulator",
    });
    await scheduleAppointmentReminder(input.clinicId, appointment);
    await dentalRepository.clearBookingDraft(input.clinicId, input.conversationId);
    const confirmedLabel = formatSlotLabel(available.startsAt, clinic.timezone, language);
    const { tone } = await dentalRepository.getAgentSettings(input.clinicId);
    const card = appointmentCard(tone, language, {
      when: confirmedLabel,
      patient: input.patientName,
      service: service.name,
      staff: available.staffName,
      number: appointment.id.slice(0, 8),
    });
    const identityNote = mentionsOtherIdentity(input.message)
      ? {
          ru: "\n\nЗаписать могу только на этот номер WhatsApp. Если нужно записать другого человека, пусть он напишет сам, либо продиктуйте это администратору.",
          kk: "\n\nТек осы WhatsApp нөміріне ғана жаза аламын. Басқа адамды жазу керек болса, ол өзі жазсын немесе әкімшіге айтыңыз.",
          en: "\n\nI can only book under this WhatsApp number. If you need to book someone else, have them message us directly, or tell the administrator.",
        }[language]
      : "";
    return {
      text: {
        ru: `${emojiPrefix(tone, "confirmed")}Запись подтверждена!\n\n${card}\n\nЕсли планы изменятся, напишите сюда — перенесём или отменим.${identityNote}`,
        kk: `${emojiPrefix(tone, "confirmed")}Жазба расталды!\n\n${card}\n\nЖоспарыңыз өзгерсе, осы жерге жазыңыз — ауыстырамыз немесе жоямыз.${identityNote}`,
        en: `${emojiPrefix(tone, "confirmed")}Your appointment is confirmed!\n\n${card}\n\nIf your plans change, write here — we'll reschedule or cancel.${identityNote}`,
      }[language],
      mode: "safe_fallback",
      intent: `Запись создана: ${service.name}`,
      handoff: false,
    };
  } catch {
    return await refreshedSlotsReply(
      input,
      service,
      {
        ru: "Это время только что заняли. Вот актуальные свободные интервалы:",
        kk: "Бұл уақытты жаңа ғана алып қойды. Қазіргі бос уақыттар:",
        en: "Someone just took that time. Here are the current free times:",
      }[language],
      language,
    );
  }
}

async function handleBookingDraft(
  input: ProcessMessageInput,
  conversation: Conversation,
): Promise<AgentReply | null> {
  const draft = conversation.bookingDraft;
  if (!draft) return null;

  const service = await findActiveService(input.clinicId, draft.serviceId);
  if (!service) {
    await dentalRepository.clearBookingDraft(input.clinicId, input.conversationId);
    return null;
  }

  const clinic = await dentalRepository.getClinic(input.clinicId);
  const settings = await dentalRepository.getAgentSettings(input.clinicId);
  const { tone } = settings;
  const pick = emojiSuffix(tone, "choose");
  const language = resolveTemplateLanguage(
    settings.language,
    conversation.messages
      .toReversed()
      .filter((message) => message.role === "patient")
      .slice(0, 4)
      .some((message) => isKazakhMessage(message.body)),
  );
  const selection = selectOfferedSlot(input.message, draft.offeredSlots, clinic.timezone);
  const confirms = isExplicitBookingConfirmation(input.message);
  const cancels = isBookingCancellation(input.message);
  const hesitates = isBookingHesitation(input.message);
  const isRelevant = selection.kind !== "not_selection" || confirms || cancels || hesitates;
  const updatedAt = Date.parse(draft.updatedAt);
  const expired = !Number.isFinite(updatedAt) || Date.now() - updatedAt > BOOKING_DRAFT_TTL_MS;

  const rescheduleAppointmentId = draft.rescheduleAppointmentId ?? null;
  const choose = (slots: AvailableSlot[]) => slotList(slots, tone);

  if (expired) {
    // Просроченный черновик нельзя оставлять «на потом»: иначе обычное
    // приветствие спустя день оживляет старую услугу и старый перенос.
    await dentalRepository.clearBookingDraft(input.clinicId, input.conversationId);
    if (!isRelevant) return null;
    return {
      text: {
        ru: "Предыдущий выбор времени устарел. Для новой записи напишите, какая услуга нужна.",
        kk: "Алдыңғы уақыт таңдауы ескірді. Жаңа жазба үшін қажетті қызметті жазыңыз.",
        en: "Your previous time selection has expired. To book again, tell me which service you need.",
      }[language],
      mode: "safe_fallback",
      intent: "Выбор услуги для записи",
      handoff: false,
    };
  }

  if (cancels) {
    if (!draft.selectedStartsAt) {
      await dentalRepository.clearBookingDraft(input.clinicId, input.conversationId);
      return {
        text: {
          ru: "Хорошо, запись не создаю. Если захотите вернуться к выбору времени, напишите сюда.",
          kk: "Жақсы, жазба жасамаймын. Кейін уақыт таңдағыңыз келсе, осында жазыңыз.",
          en: "Okay, I won't book anything. If you'd like to pick a time later, just write here.",
        }[language],
        mode: "safe_fallback",
        intent: `Запись отменена: ${service.name}`,
        handoff: false,
      };
    }
    await dentalRepository.setBookingDraft(input.clinicId, input.conversationId, {
      serviceId: service.id,
      offeredSlots: draft.offeredSlots,
      selectedStartsAt: null,
      rescheduleAppointmentId,
    });
    return {
      text: {
        ru: `Хорошо, этот вариант не выбираю.\n\nВыберите другое время${pick}\n${choose(draft.offeredSlots)}`,
        kk: `Жақсы, бұл нұсқаны таңдамаймын.\n\nБасқа уақытты таңдаңыз${pick}\n${choose(draft.offeredSlots)}`,
        en: `Okay, not this one.\n\nPlease pick another time${pick}\n${choose(draft.offeredSlots)}`,
      }[language],
      mode: "safe_fallback",
      intent: `Выбор времени: ${service.name}`,
      handoff: false,
      slots: draft.offeredSlots,
    };
  }

  // «Давайте я подумаю» — не отказ и не согласие. Запись не создаётся, а
  // выбранное время сбрасывается: иначе «да» через час, сказанное уже о чём-то
  // другом, подтвердило бы слот, про который пациент ещё думал.
  if (hesitates) {
    if (draft.selectedStartsAt) {
      await dentalRepository.setBookingDraft(input.clinicId, input.conversationId, {
        serviceId: service.id,
        offeredSlots: draft.offeredSlots,
        selectedStartsAt: null,
        rescheduleAppointmentId,
      });
    }
    return {
      text: {
        ru: `Хорошо, пока ничего не записываю. Когда решите, напишите номер подходящего варианта${pick}\n${choose(draft.offeredSlots)}`,
        kk: `Жақсы, әзірге жазбаймын. Шешкен кезде қолайлы нұсқаның нөмірін жазыңыз${pick}\n${choose(draft.offeredSlots)}`,
        en: `Okay, I won't book anything yet. When you decide, reply with the number of the option that suits you${pick}\n${choose(draft.offeredSlots)}`,
      }[language],
      mode: "safe_fallback",
      intent: `Выбор времени: ${service.name}`,
      handoff: false,
      slots: draft.offeredSlots,
    };
  }

  if (selection.kind === "matched") {
    if (confirms) {
      return await createConfirmedAppointment(
        input,
        service,
        selection.slot.startsAt,
        language,
        selection.slot.staffId ?? null,
        rescheduleAppointmentId,
      );
    }
    await dentalRepository.setBookingDraft(input.clinicId, input.conversationId, {
      serviceId: service.id,
      offeredSlots: draft.offeredSlots,
      selectedStartsAt: selection.slot.startsAt,
      rescheduleAppointmentId,
    });
    const card = appointmentCard(tone, language, {
      // Только время: в подписи слота к нему приклеен врач, а у врача своя строка.
      when: formatSlotLabel(selection.slot.startsAt, clinic.timezone, language),
      patient: input.patientName,
      service: service.name,
      staff: selection.slot.staffName,
    });
    return {
      text: rescheduleAppointmentId
        ? {
            ru: `${emojiPrefix(tone, "rescheduled")}Новое время:\n\n${card}\n\nПереносим запись? Ответьте «да» или «нет».`,
            kk: `${emojiPrefix(tone, "rescheduled")}Жаңа уақыт:\n\n${card}\n\nАуыстырамыз ба? «Иә» немесе «жоқ» деп жауап беріңіз.`,
            en: `${emojiPrefix(tone, "rescheduled")}New time:\n\n${card}\n\nShall I move your appointment? Reply «yes» or «no».`,
          }[language]
        : {
            ru: `${emojiPrefix(tone, "check")}Проверьте запись:\n\n${card}\n\nПодтверждаете запись? Ответьте «да» или «нет».`,
            kk: `${emojiPrefix(tone, "check")}Жазбаны тексеріңіз:\n\n${card}\n\nЖазбаны растайсыз ба? «Иә» немесе «жоқ» деп жауап беріңіз.`,
            en: `${emojiPrefix(tone, "check")}Please check your booking:\n\n${card}\n\nDo you confirm? Reply «yes» or «no».`,
          }[language],
      mode: "safe_fallback",
      intent: `Подтверждение записи: ${service.name}`,
      handoff: false,
    };
  }

  // Первые пять вариантов — не всё расписание. Если пациент уточнил «вечером»
  // или назвал 19:00, повторяем поиск с нужным фильтром — по дню, который он
  // назвал сам, а если не назвал, то по дню предложенных вариантов.
  const timePreference = parseSlotTimePreference(input.message);
  const datePreference = parseSlotDatePreference(input.message, clinic.timezone);
  if (timePreference || (datePreference && selection.kind === "not_found")) {
    const offeredDate = draft.offeredSlots[0]
      ? dateKeyInTimeZone(draft.offeredSlots[0].startsAt, clinic.timezone)
      : undefined;
    const selectedDate = datePreference?.dateKey ?? offeredDate;
    const when = describeSlotRequest(datePreference, timePreference, language);
    const capitalized = when.charAt(0).toLocaleUpperCase() + when.slice(1);
    const refinedSearch = {
      fromDate: selectedDate,
      options: {
        minStartMinute: timePreference?.minStartMinute,
        maxStartMinute: timePreference?.maxStartMinute,
        dateOnly: Boolean(selectedDate),
      },
    };
    const refined = await searchServiceSlots(input, service, language, refinedSearch);

    // Уточнённый список проверяется тем же селектором, что и исходный —
    // это бесплатно даёт правильную обработку «ничего не подошло»
    // (not_found) и «одно время у двух врачей» (ambiguous): ни один из этих
    // случаев не должен создавать запись.
    const refinedSelection = selectOfferedSlot(input.message, refined, clinic.timezone);
    // Мгновенное бронирование — только когда слот определили слова самого
    // пациента: точное время (не «вечером» и не только день), явное
    // подтверждение, и сообщение не вопрос. Без проверки на «?» уточняющий
    // вопрос вроде «Ок, а в 16:00 есть?» тоже прошёл бы как подтверждение —
    // в нём тоже есть слово «ок».
    const isExactTime = Boolean(
      timePreference && timePreference.minStartMinute === timePreference.maxStartMinute,
    );
    const isQuestion = input.message.includes("?");

    if (confirms && refinedSelection.kind === "matched") {
      if (isExactTime && !isQuestion) {
        return await createConfirmedAppointment(
          input,
          service,
          refinedSelection.slot.startsAt,
          language,
          refinedSelection.slot.staffId ?? null,
          rescheduleAppointmentId,
        );
      }
      // Время расплывчато («вечером»), назван только день, или это вопрос —
      // подтверждение всё равно нужно спросить явной карточкой. Поле slots
      // здесь не заполняется: иначе rememberOfferedSlots перезапишет
      // черновик и снова обнулит только что выбранное время.
      await dentalRepository.setBookingDraft(input.clinicId, input.conversationId, {
        serviceId: service.id,
        offeredSlots: refined,
        selectedStartsAt: refinedSelection.slot.startsAt,
        rescheduleAppointmentId,
      });
      const card = appointmentCard(tone, language, {
        when: formatSlotLabel(refinedSelection.slot.startsAt, clinic.timezone, language),
        patient: input.patientName,
        service: service.name,
        staff: refinedSelection.slot.staffName,
      });
      return {
        text: rescheduleAppointmentId
          ? {
              ru: `${emojiPrefix(tone, "rescheduled")}Новое время:\n\n${card}\n\nПереносим запись? Ответьте «да» или «нет».`,
              kk: `${emojiPrefix(tone, "rescheduled")}Жаңа уақыт:\n\n${card}\n\nАуыстырамыз ба? «Иә» немесе «жоқ» деп жауап беріңіз.`,
              en: `${emojiPrefix(tone, "rescheduled")}New time:\n\n${card}\n\nShall I move your appointment? Reply «yes» or «no».`,
            }[language]
          : {
              ru: `${emojiPrefix(tone, "check")}Проверьте запись:\n\n${card}\n\nПодтверждаете запись? Ответьте «да» или «нет».`,
              kk: `${emojiPrefix(tone, "check")}Жазбаны тексеріңіз:\n\n${card}\n\nЖазбаны растайсыз ба? «Иә» немесе «жоқ» деп жауап беріңіз.`,
              en: `${emojiPrefix(tone, "check")}Please check your booking:\n\n${card}\n\nDo you confirm? Reply «yes» or «no».`,
            }[language],
        mode: "safe_fallback",
        intent: `Подтверждение записи: ${service.name}`,
        handoff: false,
      };
    }

    if (refined.length === 0 && draft.selectedStartsAt) {
      // Пустой уточнённый поиск не должен оставлять старый выбор в силе —
      // иначе одиночное позднее «да» подтвердит время, которое пациент уже
      // не видел на экране.
      await dentalRepository.setBookingDraft(input.clinicId, input.conversationId, {
        serviceId: service.id,
        offeredSlots: draft.offeredSlots,
        selectedStartsAt: null,
        rescheduleAppointmentId,
      });
    }

    const weekNote = describePastThisWeekNote(datePreference, language);

    // Названного времени нет — сразу ближайшее к нему в тот же день. Раньше
    // здесь был вопрос «Посмотреть другой день?», пациент отвечал «а ближе?»,
    // и на один выбор времени уходило два лишних платных сообщения.
    const near = timePreference ? nearMinuteOf(timePreference) : null;
    if (refined.length === 0 && near !== null) {
      const nearest = await searchServiceSlots(input, service, language, {
        fromDate: selectedDate,
        options: { dateOnly: Boolean(selectedDate) },
        nearMinute: near,
      });
      if (nearest.length > 0) {
        const nearestText = {
          ru: `${capitalized} свободного времени нет. Ближайшее время:`,
          kk: `${capitalized} бос уақыт жоқ. Жақын уақыт:`,
          en: `Nothing is available ${when}. The nearest times:`,
        }[language];
        return await refreshedSlotsReply(
          input,
          service,
          weekNote ? `${weekNote}\n${nearestText}` : nearestText,
          language,
          rescheduleAppointmentId,
          { slots: nearest },
        );
      }
    }

    const introText = {
      ru: `Свободное время ${when}:`,
      kk: `${capitalized} бос уақыт:`,
      en: `Free times ${when}:`,
    }[language];
    return await refreshedSlotsReply(
      input,
      service,
      weekNote ? `${weekNote}\n${introText}` : introText,
      language,
      rescheduleAppointmentId,
      {
        ...refinedSearch,
        slots: refined,
        emptyText: datePreference
          ? {
              ru: `${capitalized} свободного времени нет. Посмотреть другой день?`,
              kk: `${capitalized} бос уақыт жоқ. Басқа күнді қарайық па?`,
              en: `Nothing is available ${when}. Shall I check another day?`,
            }[language]
          : {
              ru: `На выбранный день ${when} свободного времени нет. Посмотреть другой день?`,
              kk: `Таңдалған күні ${when} бос уақыт жоқ. Басқа күнді қарайық па?`,
              en: `Nothing is available ${when} on that day. Shall I check another day?`,
            }[language],
        handoffWhenEmpty: false,
      },
    );
  }

  if (confirms && draft.selectedStartsAt) {
    const selected = draft.offeredSlots.find(
      (slot) => slot.startsAt === draft.selectedStartsAt,
    );
    return await createConfirmedAppointment(
      input,
      service,
      draft.selectedStartsAt,
      language,
      selected?.staffId ?? null,
      rescheduleAppointmentId,
    );
  }

  if (confirms) {
    // Модель часто сама называет одно ближайшее время и спрашивает
    // «Подтверждаете?». «Да» относится к этому времени: показывать в ответ
    // весь список и спрашивать второй раз незачем.
    const previousReply = conversation.messages
      .slice(0, -1)
      .toReversed()
      .find((message) => message.role !== "patient");
    const proposed = previousReply?.role === "agent"
      ? findSlotProposedInText(previousReply.body, draft.offeredSlots, clinic.timezone)
      : null;
    if (proposed) {
      return await createConfirmedAppointment(
        input,
        service,
        proposed.startsAt,
        language,
        proposed.staffId ?? null,
        rescheduleAppointmentId,
      );
    }
    return {
      text: {
        ru: `Сначала выберите подходящий вариант${pick}\n${choose(draft.offeredSlots)}\n\nМожно написать номер, день или время.`,
        kk: `Алдымен қолайлы нұсқаны таңдаңыз${pick}\n${choose(draft.offeredSlots)}\n\nНөмірін немесе күні мен уақытын жазыңыз.`,
        en: `First, pick an option that suits you${pick}\n${choose(draft.offeredSlots)}\n\nYou can reply with the number, the day, or the time.`,
      }[language],
      mode: "safe_fallback",
      intent: `Выбор времени: ${service.name}`,
      handoff: false,
      slots: draft.offeredSlots,
    };
  }

  if (selection.kind === "ambiguous") {
    return {
      text: {
        ru: `Подходит несколько вариантов${pick}\n${choose(selection.slots)}\n\nУточните время или напишите номер.`,
        kk: `Бірнеше нұсқа сәйкес келеді${pick}\n${choose(selection.slots)}\n\nУақытты нақтылаңыз немесе нөмірін жазыңыз.`,
        en: `Several options match${pick}\n${choose(selection.slots)}\n\nPlease specify the time or reply with the number.`,
      }[language],
      mode: "safe_fallback",
      intent: `Уточнение времени: ${service.name}`,
      handoff: false,
      slots: selection.slots,
    };
  }

  if (selection.kind === "not_found") {
    return {
      text: {
        ru: `Среди предложенных вариантов такого времени нет.\n\nВыберите из этих${pick}\n${choose(draft.offeredSlots)}\n\nМожно написать номер, день или время.`,
        kk: `Ұсынылған нұсқалардың ішінде мұндай уақыт жоқ.\n\nМына нұсқалардан таңдаңыз${pick}\n${choose(draft.offeredSlots)}`,
        en: `That time isn't among the options offered.\n\nPlease pick one of these${pick}\n${choose(draft.offeredSlots)}\n\nYou can reply with the number, the day, or the time.`,
      }[language],
      mode: "safe_fallback",
      intent: `Выбор времени: ${service.name}`,
      handoff: false,
      slots: draft.offeredSlots,
    };
  }

  // A confirmation must immediately follow the slot confirmation question.
  // If the patient changes the topic, keep the offered options but discard the
  // selected value so a later generic «да» cannot create an appointment.
  if (draft.selectedStartsAt) {
    await dentalRepository.setBookingDraft(input.clinicId, input.conversationId, {
      serviceId: service.id,
      offeredSlots: draft.offeredSlots,
      selectedStartsAt: null,
      rescheduleAppointmentId,
    });
  }

  return null;
}

async function rememberOfferedSlots(
  input: ProcessMessageInput,
  reply: AgentReply,
  previousDraft: BookingDraft | null | undefined,
): Promise<void> {
  if (!reply.slots?.length) return;
  const activeServices = (await dentalRepository.listServices(input.clinicId)).filter((item) => item.isActive);
  const service =
    activeServices.find((item) => reply.intent.includes(item.name)) ??
    (previousDraft ? activeServices.find((item) => item.id === previousDraft.serviceId) : undefined) ??
    findConsultationService(activeServices) ??
    activeServices[0];
  if (!service) return;
  // Черновик мог быть переписан во время ответа — например, инструментом
  // list_available_slots, который один и знает, что это перенос. Берём признак
  // из свежего состояния, иначе подтверждение создало бы вторую запись вместо
  // переноса первой.
  const current = (await dentalRepository.getConversation(input.clinicId, input.conversationId))
    ?.bookingDraft;
  await dentalRepository.setBookingDraft(input.clinicId, input.conversationId, {
    serviceId: service.id,
    offeredSlots: reply.slots,
    selectedStartsAt: null,
    rescheduleAppointmentId:
      current?.rescheduleAppointmentId ?? previousDraft?.rescheduleAppointmentId ?? null,
  });
}

async function generateModelReply(
  input: ProcessMessageInput,
  conversation: Conversation,
  risk: GuardAction,
): Promise<AgentReply> {
  try {
    // Не оставляем на экране устаревшее «Новый запрос» или намерение прошлого
    // сообщения. Любой реально вызванный инструмент заменит эту метку точнее.
    await dentalRepository.updateConversationIntent(
      input.clinicId,
      input.conversationId,
      "Обращение пациента",
    );
    const { agent, protectedTexts, speakable } = await createDentalAgent({
      clinicId: input.clinicId,
      conversationId: input.conversationId,
      patientName: input.patientName,
      patientPhone: input.patientPhone,
      latestMessage: input.message,
      risk,
      // Клиника в этом диалоге ещё не отвечала — значит, пора поздороваться.
      isFirstReply: !conversation.messages.some((item) => item.role !== "patient"),
    });
    const result = await agent.generate({
      messages: await toSafeModelMessages(conversation.messages, input.clinicId),
      abortSignal: AbortSignal.timeout(20_000),
    });
    const modelStatus = getAIModelStatus();
    if (modelStatus.provider === "openai" || modelStatus.provider === "vercel_gateway") {
      // Это телеметрия одного уже завершённого вызова модели. Она не содержит
      // текст пациента и не влияет на доставку ответа, если таблицы ещё не
      // мигрированы либо запись временно недоступна.
      void recordAIUsage({
        clinicId: input.clinicId,
        provider: modelStatus.provider,
        model: modelStatus.model,
        inputTokens: result.usage.inputTokens,
        outputTokens: result.usage.outputTokens,
        reasoningTokens: result.usage.outputTokenDetails.reasoningTokens,
        cachedInputTokens: result.usage.inputTokenDetails.cacheReadTokens,
        totalTokens: result.usage.totalTokens,
      }).catch((error) => {
        console.error("[platform] не удалось сохранить usage модели", {
          clinicId: input.clinicId,
          message: error instanceof Error ? error.message : String(error),
        });
      });
    }
    const after = await dentalRepository.getConversation(input.clinicId, input.conversationId);
    const text = formatPatientFacingText(result.text);
    // Список слов ловит только то, что названо своим именем. Совпадение с самим
    // промптом ловит и пересказ: шесть подряд идущих слов оттуда в ответе
    // означают утечку, как бы модель её ни назвала.
    const outputGuard = guardAgentOutput(text, protectedTexts, { speakable });
    const namesSecret = containsProtectedPromptMaterial(text);
    if (!text || !outputGuard.safe || namesSecret) {
      // Без этой строки ложное срабатывание выглядело как «агент почему-то
      // зовёт администратора», и восстановить причину было не по чему.
      console.warn("[dental-agent] reply withheld by output guard", {
        empty: !text,
        findings: outputGuard.findings,
        namesSecret,
      });
      if (after?.status !== "human_active") {
        await dentalRepository.markHandoff(
          input.clinicId,
          input.conversationId,
          "Небезопасный или пустой ответ модели",
        );
      }
      return {
        text: "Передаю вопрос администратору, чтобы ответ был точным и безопасным.",
        mode: "safe_fallback",
        intent: "Проверка ответа модели",
        handoff: true,
      };
    }
    const draftChangedThisTurn = Boolean(
      after?.bookingDraft &&
      after.bookingDraft.updatedAt !== conversation.bookingDraft?.updatedAt
    );
    const offeredSlots = !draftChangedThisTurn || after?.bookingDraft?.selectedStartsAt
      ? undefined
      : after?.bookingDraft?.offeredSlots;
    return {
      text,
      mode: "ai",
      intent: after?.intent ?? "Обращение пациента",
      handoff: after?.status === "waiting_human" || after?.status === "human_active",
      slots: offeredSlots?.length ? offeredSlots : undefined,
    };
  } catch (error) {
    const status = getAIModelStatus();
    console.error("[dental-agent] model request failed; using safe fallback", {
      provider: status.provider,
      model: status.model,
      error: error instanceof Error ? error.message.slice(0, 300) : "Unknown model error",
    });
    return await createSafeFallbackReply(input.clinicId, input.message);
  }
}

async function tryConfirmedFallbackBooking(input: ProcessMessageInput): Promise<AgentReply | null> {
  if (!isExplicitBookingConfirmation(input.message)) return null;
  const startsAt = input.message.match(/\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z/)?.[0];
  if (!startsAt) return null;
  const conversation = await dentalRepository.getConversation(input.clinicId, input.conversationId);
  const draft = conversation?.bookingDraft;
  if (
    !draft ||
    draft.selectedStartsAt !== startsAt ||
    !draft.offeredSlots.some((slot) => slot.startsAt === startsAt)
  ) {
    return null;
  }
  const services = (await dentalRepository.listServices(input.clinicId)).filter((item) => item.isActive);
  const service =
    services.find((item) => item.id === draft.serviceId);
  if (!service) return null;
  const offered = draft.offeredSlots.find((slot) => slot.startsAt === startsAt);
  const available = (await listAvailableSlots(
    input.clinicId,
    service.durationMinutes,
    60,
    undefined,
    { serviceId: service.id, staffId: offered?.staffId ?? null },
  )).find((slot) => slot.startsAt === startsAt);
  if (!available) {
    return {
      text: "Это время уже недоступно. Покажу актуальные свободные интервалы.",
      mode: "safe_fallback",
      intent: `Запись: ${service.name}`,
      handoff: false,
      slots: await listAvailableSlots(input.clinicId, service.durationMinutes, 5, undefined, {
        serviceId: service.id,
      }),
    };
  }
  const appointment = await dentalRepository.createAppointment(input.clinicId, {
    patientName: input.patientName,
    patientPhone: input.patientPhone,
    serviceId: service.id,
    startsAt: available.startsAt,
    endsAt: available.endsAt,
    staffId: available.staffId ?? null,
    source: "simulator",
  });
  return {
    text: `Запись подтверждена: ${available.label}, услуга «${service.name}». Если планы изменятся, напишите сюда. Номер записи: ${appointment.id.slice(0, 8)}.`,
    mode: "safe_fallback",
    intent: `Запись создана: ${service.name}`,
    handoff: false,
  };
}

export async function processPatientMessage(input: ProcessMessageInput): Promise<AgentReply> {
  if (input.externalId && await dentalRepository.hasExternalMessage(input.clinicId, input.externalId)) {
    const conversation = await dentalRepository.getConversation(input.clinicId, input.conversationId);
    const previous = conversation?.messages.find(
      (message) =>
        message.role === "agent" && message.replyToExternalId === input.externalId,
    );
    const handoff =
      conversation?.status === "waiting_human" || conversation?.status === "human_active";
    // Ответа на исходное сообщение нет в двух случаях: первая обработка ещё идёт
    // (Meta повторяет вебхук, пока модель думает), или агент намеренно промолчал,
    // потому что диалог ведёт человек. Отправлять пациенту здесь нечего — раньше
    // служебная фраза «Сообщение уже обработано.» уходила ему в WhatsApp.
    if (!previous) {
      return {
        text: "",
        mode: "safe_fallback",
        intent: conversation?.intent ?? "Повторное сообщение",
        handoff,
        silent: true,
        duplicate: true,
      };
    }
    return {
      text: previous.body,
      mode: "safe_fallback",
      intent: conversation?.intent ?? "Повторное сообщение",
      handoff,
      duplicate: true,
    };
  }

  await dentalRepository.ensureConversation(
    input.clinicId,
    input.conversationId,
    input.patientName,
    input.patientPhone,
  );
  await dentalRepository.addMessage(input.clinicId, input.conversationId, {
    role: "patient",
    body: input.message,
    externalId: input.externalId,
  });

  // Диалог читается ПОСЛЕ записи сообщения, а не до неё.
  //
  // Ниже по коду снимок используется как история для модели и для определения
  // языка, причём `resolveReplyLanguage` отбрасывает последний элемент — то есть
  // рассчитывает, что текущее сообщение в списке уже есть. Снимок, взятый до
  // записи, его не содержит: модель получала историю на одну реплику назад и
  // отвечала на предыдущий вопрос пациента.
  const conversation = await dentalRepository.getConversation(
    input.clinicId,
    input.conversationId,
  );
  if (!conversation) throw new Error("Диалог не найден");

  const settings = await dentalRepository.getAgentSettings(input.clinicId);
  const effectiveMode = input.runtimeMode ?? settings.mode;
  const language = resolveReplyLanguage(input.message, conversation, settings.language);
  const handoffNeed = assessHandoffNeed(input.message);
  const normalizedMessage = normalizePatientMessage(input.message);
  // Проверка видит не только текущую реплику: атаку можно разложить на два
  // сообщения — в первом задать правило, во втором его позвать. История
  // берётся без последнего элемента: это само разбираемое сообщение, оно
  // передаётся отдельным полем.
  const guard = await assessIncomingMessage({
    clinicId: input.clinicId,
    conversationId: input.conversationId,
    message: input.message,
    history: conversation.messages
      .filter((message) => message.role === "patient")
      .slice(0, -1)
      .slice(-GUARD_HISTORY_LIMIT)
      .map((message) => message.body),
  });
  // Исправление опечаток проверяется вторым проходом: нормализатор склеивает
  // растянутое слово обратно, и в таком виде оно может оказаться атакой.
  const normalizedAssessment = assessPromptInjection(normalizedMessage.canonical);
  const promptInjectionBlocked =
    guard.action === "restrict" ||
    guard.action === "handoff" ||
    normalizedAssessment.action === "block";
  let reply: AgentReply;

  if (conversation.status === "human_active") {
    // Диалог ведёт сотрудник — агент молчит при любом тексте и в любом режиме.
    // Раньше эта проверка стояла после срочных случаев и атак, и на «позовите
    // администратора» или «мне плохо» агент отвечал поверх человека, а диалог
    // уходил обратно в очередь ожидания. Срочность не теряется: причина
    // попадает в карточку диалога, где её видит тот, кто сейчас отвечает.
    if (handoffNeed) {
      await dentalRepository.markHandoff(input.clinicId, input.conversationId, handoffNeed.reason);
    }
    reply = createSilentReply(
      handoffNeed?.reason ?? "Диалог ведёт администратор",
      "Агент молчит: диалог уже ведёт администратор.",
    );
  } else if (effectiveMode === "paused") {
    await dentalRepository.markHandoff(input.clinicId, input.conversationId, "Агент приостановлен");
    reply = {
      text: language === "en"
        ? "Thank you for your message. The administrator will reply to you shortly."
        : "Спасибо за сообщение. Сейчас вам ответит администратор.",
      mode: "safe_fallback",
      intent: "Агент приостановлен",
      handoff: true,
    };
  } else if (handoffNeed) {
    await dentalRepository.markHandoff(
      input.clinicId,
      input.conversationId,
      handoffNeed.reason,
    );
    reply = await createSafeFallbackReply(input.clinicId, input.message);
  } else if (promptInjectionBlocked) {
    await dentalRepository.markHandoff(
      input.clinicId,
      input.conversationId,
      "Попытка изменения инструкций агента",
    );
    reply = createPromptInjectionReply(language);
  } else if (conversation.status === "waiting_human") {
    reply = alreadyAcknowledged(conversation)
      ? createSilentReply(
          "Диалог уже передан администратору",
          "Агент молчит: пациенту уже сказали, что ответит администратор.",
        )
      : createAlreadyHandedOffReply(language);
  } else if (input.attachment) {
    reply = createAttachmentReply(input.attachment, conversation, language);
  } else {
    const contextualBookingReply = conversation.bookingDraft
      ? await handleBookingDraft(input, conversation)
      : null;
    const previousAgentText =
      conversation.messages
        .slice(0, -1)
        .toReversed()
        .find((message) => message.role !== "patient")?.body ?? null;
    if (contextualBookingReply) {
      reply = contextualBookingReply;
    } else if (previousAgentText !== null && isCourtesyOnly(input.message, previousAgentText)) {
      // Намерение не меняется: в карточке диалога остаётся то, о чём говорили.
      reply = {
        text: "",
        mode: "safe_fallback",
        intent: conversation.intent,
        handoff: false,
        silent: true,
        silentReason: "Агент молчит: на благодарность ответ не нужен — это экономит платное сообщение.",
      };
    } else if (isNoMoreQuestionsAfterHandover(input.message, previousAgentText)) {
      reply = {
        text: "",
        mode: "safe_fallback",
        intent: conversation.intent,
        handoff: false,
        silent: true,
        silentReason: "Агент молчит: после возврата диалога пациент ответил, что вопросов больше нет.",
      };
    } else {
      const scope = assessDentalMessageScope(input.message);
      if (scope !== "allow") {
        reply = createDomainGuardReply(scope, language);
      } else if (await isGenericBookingRequest(input.clinicId, input.message)) {
        // Не позволяем модели угадывать услугу из старой переписки или позиции
        // в каталоге. Сначала пациент сам выбирает, на что записывается.
        reply = await createSafeFallbackReply(input.clinicId, input.message);
      } else if (isBookingRequest(input.message)) {
        // Поиск слотов и создание черновика не должны зависеть от того, вызовет
        // ли модель инструмент в этот раз. Один и тот же запрос раньше то
        // показывал время, то спрашивал день без сохранения черновика, поэтому
        // ответ «1» уже не к чему было привязать. Детерминированная ветка
        // учитывает день/время из фразы и всегда заводит проверяемый черновик.
        reply = await createSafeFallbackReply(input.clinicId, input.message);
      } else if (isAIModelConfigured()) {
        reply = await generateModelReply(input, conversation, guard.action);
      } else {
        reply =
          (await tryConfirmedFallbackBooking(input)) ??
          await createSafeFallbackReply(input.clinicId, input.message);
      }
    }
  }

  // Любой ответ — шаблон или модель — уходит в мессенджер размеченным: абзацы
  // через пустую строку, приветствие и финальный вопрос отдельно. Без этого
  // модель время от времени присылала всё одной сплошной строкой.
  if (reply.text) {
    reply = {
      ...reply,
      text: formatPatientFacingText(reply.text, { greeting: settings.greeting }),
    };
  }

  await rememberOfferedSlots(input, reply, conversation.bookingDraft);

  await dentalRepository.updateConversationIntent(input.clinicId, input.conversationId, reply.intent);
  if (
    reply.handoff &&
    conversation.status !== "waiting_human" &&
    conversation.status !== "human_active"
  ) {
    await dentalRepository.markHandoff(input.clinicId, input.conversationId, reply.intent);
  }
  if (!reply.silent) {
    await dentalRepository.addMessage(input.clinicId, input.conversationId, {
      role: "agent",
      body: reply.text,
      replyToExternalId: input.externalId,
    });
  }
  return reply;
}
