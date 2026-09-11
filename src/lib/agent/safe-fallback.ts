import { listAvailableSlots } from "@/lib/booking/slots";
import { foldKazakhText, formatSlotLabel, isKazakhMessage } from "@/lib/agent/language";
import { normalizePatientMessage } from "@/lib/agent/message-normalizer";
import {
  isAppointmentCancelIntent,
  isAppointmentRescheduleIntent,
} from "@/lib/agent/booking-dialog";
import {
  findConsultationService,
  matchServiceByText,
} from "@/lib/agent/service-match";
import { dentalRepository } from "@/lib/data/repository";
import { servicePriceVariants, slotLabelWithStaff } from "@/lib/staff/roster";
import { emojiPrefix, optionList } from "@/lib/agent/emoji";
import { assessHandoffNeed, HUMAN_REQUEST_REASON } from "@/lib/agent/triage";
import type { AgentReply, DentalService } from "@/lib/domain-types";

const BOOKING_WORDS = [
  "запис",
  "свободн",
  "время",
  "когда можно",
  "прием",
  "приём",
  "жазыл",
  "кабылдау",
  "бос уакыт",
  "бос орын",
];
const UNKNOWN_DENTAL_TOPICS = [
  "протез",
  "протезирование",
  "имплант",
  "коронка",
  "виниры",
  "чистка",
  "отбеливание",
  "тазалау",
  "агарту",
];
/**
 * Жалоба на зуб без названия услуги.
 *
 * Пациент почти никогда не пишет «первичная консультация» — он пишет «зуб
 * болит». Раньше такое сообщение попадало в общий ответ «я виртуальный
 * администратор, чем помочь?», хотя помочь тут можно сразу: назвать осмотр и
 * предложить ближайшее время.
 */
const PAIN_COMPLAINT_PATTERN =
  /(?:^|\s)(?:бол(?:ит|ят|ь|и|ел\p{L}*|ьно)|ноет|ноют|сыздап|ауыр(?:ад\p{L}*|ып|ы|у)?|сколол\p{L}*|откол(?:ол|олс|ся)\p{L}*|треснул\p{L}*|чувствительн\p{L}*)(?=\s|[!?.,]|$)/u;

const SERVICE_LIST_PATTERNS = [
  /(?:какие|какой)\s+(?:у\s+вас\s+)?услуг/u,
  /что\s+(?:вы\s+)?лечите/u,
  /чем\s+(?:вы\s+)?занимаетесь/u,
  /что\s+у\s+вас\s+есть/u,
  /кандай\s+кызмет/u,
  /кызметтер/u,
  /не\s+емдейсиз/u,
];
const HOW_TO_BOOK_PATTERNS = [
  /как\s+(?:мне\s+)?запис/u,
  /калай\s+(?:кабылдауга\s+)?жазыл/u,
  /how\s+(?:can\s+i\s+)?book/u,
];

function normalize(value: string, vocabulary: string[] = []) {
  return normalizePatientMessage(value, vocabulary).canonical;
}

function hasPriceIntent(message: string): boolean {
  const normalized = normalize(message);
  return /(?:^|\s)(?:цен\p{L}*|стоимост\p{L}*|прайс\p{L}*|сколько(?:\s+(?:стоит|стоят|будет))?|багас\p{L}*|канша)(?=\s|[?!.,]|$)/u.test(
    normalized,
  );
}

function hasServiceListIntent(normalized: string): boolean {
  return SERVICE_LIST_PATTERNS.some((pattern) => pattern.test(normalized));
}

export function formatPrice(service: DentalService, language: "ru" | "kk" = "ru"): string {
  const money = new Intl.NumberFormat("ru-RU").format;
  if (service.priceType === "fixed" && service.priceFrom !== null) {
    return `${money(service.priceFrom)} ₸`;
  }
  if (service.priceType === "range" && service.priceFrom !== null && service.priceTo !== null) {
    return language === "kk"
      ? `${money(service.priceFrom)}–${money(service.priceTo)} ₸`
      : `от ${money(service.priceFrom)} до ${money(service.priceTo)} ₸`;
  }
  return language === "kk"
    ? "нақты бағасы дәрігер тексергеннен кейін анықталады"
    : "точная стоимость определяется после осмотра";
}

export async function createSafeFallbackReply(clinicId: string, message: string): Promise<AgentReply> {
  const services = await dentalRepository.listServices(clinicId);
  const settings = await dentalRepository.getAgentSettings(clinicId);
  const [fallbackClinic, staff] = await Promise.all([
    dentalRepository.getClinic(clinicId),
    dentalRepository.listStaff(clinicId),
  ]);

  /**
   * Цена услуги словами. При общем прайсе — одна цифра; когда цена зависит от
   * врача — перечисление по врачам: назвать одну означало бы назвать чужую.
   */
  const priceText = (service: DentalService): string => {
    const variants = servicePriceVariants(service, staff, fallbackClinic.pricingMode);
    if (variants.length === 0) return formatPrice(service, kazakh ? "kk" : "ru");
    return variants
      .map((variant) => `${variant.label} — ${formatPrice(variant.service, kazakh ? "kk" : "ru")}`)
      .join("; ");
  };
  /** Значок для блока. В формальном тоне возвращает пустую строку. */
  const mark = (key: Parameters<typeof emojiPrefix>[1]) => emojiPrefix(settings.tone, key);
  const serviceVocabulary = services.flatMap((service) => [service.name, ...service.aliases]);
  const normalized = normalize(message, [...serviceVocabulary, ...UNKNOWN_DENTAL_TOPICS]);
  const kazakh = isKazakhMessage(message);
  const handoffNeed = assessHandoffNeed(message);
  if (handoffNeed) {
    const humanRequested = handoffNeed.reason === HUMAN_REQUEST_REASON;
    return {
      text: humanRequested
        ? kazakh
          ? "Әкімшіні қосамын. Ол сізге осы чатта жауап береді."
          : "Подключаю администратора. Он ответит вам в этом чате."
        : kazakh
          ? "Хабарламаңызды әкімшіге жіберемін. Жағдайыңыз тез нашарласа немесе өміріңізге қауіп төнсе, шұғыл медициналық көмекке жүгініңіз."
          : settings.emergencyText,
      mode: "safe_fallback",
      intent: handoffNeed.reason,
      handoff: true,
    };
  }

  // Отмену и перенос ведёт агент с моделью: там есть инструменты и состояние
  // диалога. Детерминированный режим включается, когда модель недоступна, и
  // трогать чужой календарь вслепую здесь нельзя — но и молчать нельзя: приём
  // останется занятым, а пациент не придёт.
  if (isAppointmentCancelIntent(message) || isAppointmentRescheduleIntent(message)) {
    const cancels = isAppointmentCancelIntent(message);
    return {
      text: kazakh
        ? cancels
          ? "Жазбаңызды әкімшіге жіберемін — ол оны жойып, растайды."
          : "Ауыстыру туралы өтінішіңізді әкімшіге жібердім — ол жаңа уақытты ұсынады."
        : cancels
          ? "Передаю вашу просьбу администратору — он отменит запись и подтвердит это здесь."
          : "Передаю просьбу о переносе администратору — он предложит новое время в этом чате.",
      mode: "safe_fallback",
      intent: cancels ? "Отмена записи" : "Перенос записи",
      handoff: true,
    };
  }

  const service = matchServiceByText(message, services);
  if (service && !service.isActive) {
    const referral = service.referral;
    return {
      text: kazakh
        ? referral
          ? `Қазір «${service.name}» қызметін көрсетпейміз.\n\n${mark("staff")}Мына маманға жүгінуге болады:\n${referral.specialistName}\n${mark("phone")}${referral.phone}`
          : `Қазір «${service.name}» қызметін көрсетпейміз. Әкімші басқа нұсқаларды ұсынады.`
        : referral
          ? `Мы сейчас не оказываем услугу «${service.name}».\n\n${mark("staff")}Можем направить к специалисту:\n${referral.specialistName}\n${mark("phone")}${referral.phone}`
          : `Мы сейчас не оказываем услугу «${service.name}». Администратор подскажет возможные варианты.`,
      mode: "safe_fallback",
      intent: `Нет услуги: ${service.name}`,
      handoff: !referral,
    };
  }

  if (!service && UNKNOWN_DENTAL_TOPICS.some((topic) => normalized.includes(normalize(topic)))) {
    const active = services.filter((item) => item.isActive);
    return {
      text: kazakh
        ? `Бұл қызметті клиникадан таппадым.\n\n${mark("services")}Қазір қолжетімді қызметтер:\n${active.map((item) => `• ${item.name}`).join("\n")}\n\nҚайсысы туралы айтып берейін?`
        : `Не нашёл эту услугу в клинике.\n\n${mark("services")}Сейчас доступны:\n${active.map((item) => `• ${item.name}`).join("\n")}\n\nО какой рассказать подробнее?`,
      mode: "safe_fallback",
      intent: "Услуга не настроена",
      handoff: false,
    };
  }

  // Жалоба на боль — тоже запрос на приём, просто выраженный словами пациента.
  const painComplaint = PAIN_COMPLAINT_PATTERN.test(normalized);
  const asksBooking = BOOKING_WORDS.some((word) => normalized.includes(word)) || painComplaint;
  if (asksBooking) {
    const active = services.filter((item) => item.isActive);
    if (active.length === 0) {
      return {
        text: kazakh
          ? "Қазір қызметтер тізімі қолжетімсіз. Сұрауды әкімшіге жіберемін."
          : "Сейчас список услуг недоступен. Передаю запрос администратору.",
        mode: "safe_fallback",
        intent: "Запись на приём",
        handoff: true,
      };
    }
    // Услуга либо названа пациентом, либо это осмотр. Третьего варианта нет:
    // подставлять первую услугу каталога — значит предлагать человеку с болью
    // брекеты только потому, что они стоят в списке первыми.
    const asksHowToBook = HOW_TO_BOOK_PATTERNS.some((pattern) => pattern.test(normalized));
    const bookingService =
      service ?? (asksHowToBook ? undefined : findConsultationService(active));
    if (!bookingService) {
      return {
        text: kazakh
          ? `${mark("services")}Жазылу үшін қажетті қызметті жазыңыз.\n\nҚазір қолжетімді:\n${active.map((item) => `• ${item.name}`).join("\n")}`
          : `${mark("services")}Чтобы записаться, напишите нужную услугу.\n\nСейчас доступны:\n${active.map((item) => `• ${item.name}`).join("\n")}`,
        mode: "safe_fallback",
        intent: "Выбор услуги для записи",
        handoff: false,
      };
    }
    const duration = bookingService?.durationMinutes ?? 60;
    const clinic = fallbackClinic;
    const providers = staff.filter((item) => item.isActive).length;
    const slots = (await listAvailableSlots(clinicId, duration, 5, undefined, {
      serviceId: bookingService.id,
    })).map((slot) => ({
      ...slot,
      label: slotLabelWithStaff(
        formatSlotLabel(slot.startsAt, clinic.timezone, kazakh ? "kk" : "ru"),
        slot.staffName,
        providers,
      ),
    }));
    // Со словами сочувствия и названием услуги, а не сухим списком: пациент
    // написал о боли, а не попросил расписание.
    const opener = painComplaint
      ? kazakh
        ? `Тіс ауырса, созбаған дұрыс.\n\n${mark("services")}«${bookingService.name}» — ${priceText(bookingService)}.\n\n`
        : `Понимаю, с болью лучше не тянуть.\n\n${mark("services")}Подойдёт «${bookingService.name}» — ${priceText(bookingService)}.\n\n`
      : "";
    const options = optionList(settings.tone, slots.map((slot) => slot.label));
    return {
      text: slots.length
        ? kazakh
          ? `${opener}${mark("slots")}Мына бос уақыттарды ұсына аламын:\n${options}\n\nСәйкес нұсқаның нөмірін жазыңыз — жазбаны жасамас бұрын растауыңызды сұраймын.`
          : `${opener}${mark("slots")}Могу предложить свободное время:\n${options}\n\nНапишите номер подходящего варианта — перед записью я попрошу подтверждение.`
        : kazakh
          ? "Жақын күндерге бос уақыт табылмады. Сұрауды әкімшіге жіберемін."
          : "Свободных интервалов на ближайшие дни не найдено. Передаю запрос администратору.",
      mode: "safe_fallback",
      intent: `Запись: ${bookingService.name}`,
      handoff: slots.length === 0,
      slots,
    };
  }

  if (service) {
    const price = priceText(service);
    const asksPrice = hasPriceIntent(message);
    const about = service.description?.trim() ? `\n\n${service.description.trim()}` : "";
    return {
      text: kazakh
        ? asksPrice
          ? `${mark("price")}«${service.name}» — ${price}.\n\nБос уақытты қарап берейін бе?`
          : `${mark("services")}Иә, «${service.name}» қызметі бар.\n\n${mark("price")}Бағасы: ${price}.\n\nБос уақытты қарап берейін бе?`
        : asksPrice
          ? `${mark("price")}${service.name} — ${price}.${about}\n\nХотите подобрать свободное время?`
          : `${mark("services")}Да, мы оказываем услугу «${service.name}».${about}\n\n${mark("price")}Стоимость: ${price}.\n\nХотите подобрать время?`,
      mode: "safe_fallback",
      intent: service.name,
      handoff: false,
    };
  }

  if (hasPriceIntent(message)) {
    const active = services.filter((item) => item.isActive);
    // В прайс-листе цены базовые. Если они зависят от врача, об этом нужно
    // сказать сразу: иначе пациент запомнит цифру, которой у его врача нет.
    const dependsOnStaff = active.some(
      (item) => servicePriceVariants(item, staff, fallbackClinic.pricingMode).length > 0,
    );
    const note = dependsOnStaff
      ? kazakh
        ? "\n\nБағалар дәрігерге байланысты өзгеше болуы мүмкін."
        : "\n\nУ разных врачей цены могут отличаться."
      : "";
    return {
      text: active.length
        ? kazakh
          ? `${mark("price")}Қазіргі бағалар:\n${active.map((item) => `• ${item.name} — ${formatPrice(item, "kk")}`).join("\n")}${note}\n\nТолығырақ білу немесе уақыт таңдау үшін қызмет атауын жазыңыз.`
          : `${mark("price")}Актуальные цены:\n${active.map((item) => `• ${item.name} — ${formatPrice(item)}`).join("\n")}${note}\n\nНапишите название услуги, если хотите узнать подробности или подобрать время.`
        : kazakh
          ? "Қазір бағалар тізімі қолжетімсіз. Сұрауды әкімшіге жіберемін."
          : "Сейчас прайс-лист недоступен. Передаю вопрос администратору.",
      mode: "safe_fallback",
      intent: "Запрос прайс-листа",
      handoff: active.length === 0,
    };
  }

  if (hasServiceListIntent(normalized)) {
    const active = services.filter((item) => item.isActive);
    return {
      text: kazakh
        ? `${mark("services")}Қазір мына қызметтер қолжетімді:\n${active.map((item) => `• ${item.name} — ${formatPrice(item, "kk")}`).join("\n")}\n\nҚайсысы туралы толығырақ айтып берейін?`
        : `${mark("services")}Сейчас доступны:\n${active.map((item) => `• ${item.name} — ${formatPrice(item)}`).join("\n")}\n\nО какой услуге рассказать подробнее?`,
      mode: "safe_fallback",
      intent: "Список услуг",
      handoff: false,
    };
  }

  // Приветствие из настроек, а не зашитая фраза: владелец правит его в админке,
  // и раньше это поле не влияло вообще ни на что.
  const greeting = settings.greeting.trim();
  return {
    text: kazakh
      ? `${mark("greeting")}Мен клиниканың виртуалды әкімшісімін. Қызметтер мен бағалар туралы айтып, қабылдауға уақыт таңдауға көмектесемін. Не білгіңіз келеді?`
      : greeting
        ? `${mark("greeting")}${greeting}`
        : `${mark("greeting")}Я виртуальный администратор клиники. Могу рассказать об услугах и ценах или помочь выбрать время записи. Что вас интересует?`,
    mode: "safe_fallback",
    intent: "Неопределённый запрос",
    handoff: false,
  };
}
