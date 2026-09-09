import { listAvailableSlots } from "@/lib/booking/slots";
import { foldKazakhText, formatSlotLabel, isKazakhMessage } from "@/lib/agent/language";
import { normalizePatientMessage } from "@/lib/agent/message-normalizer";
import { dentalRepository } from "@/lib/data/repository";
import { servicePriceVariants, slotLabelWithStaff } from "@/lib/staff/roster";
import type { AgentReply, DentalService } from "@/lib/domain-types";

const EMERGENCY_WORDS = [
  "сильная боль",
  "опух",
  "отек",
  "отёк",
  "кровотечение",
  "температура",
  "не могу дышать",
  "травма",
  "катты ауырады",
  "исип кетті",
  "кан кету",
  "дем ала алмаймын",
  "жаракат",
];
const HUMAN_REQUEST_PATTERNS = [
  /^(?:человек|администратор|оператор)[.!?]?$/u,
  /(?:позовите|пригласите|подключите|дайте|нужен|нужна|хочу)\s+(?:живого\s+)?(?:человека|администратора|оператора)/u,
  /(?:пусть|может)\s+(?:мне\s+)?(?:позвонит|ответит|напишет)\s+(?:человек|администратор|оператор)/u,
  /(?:администратормен|оператормен)\s+(?:сойлес|сөйлес|байланыс)/u,
  /(?:адамды|администраторды|операторды)\s+(?:косыңыз|қосыңыз|шакырыныз|шақырыңыз)/u,
  /^(?:адам|администратор|оператор)[.!?]?$/u,
];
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

function matchService(message: string, services: DentalService[]): DentalService | undefined {
  const vocabulary = services.flatMap((service) => [service.name, ...service.aliases]);
  const normalized = normalize(message, vocabulary);
  return services.find((service) =>
    [service.name, ...service.aliases].some((alias) => normalized.includes(foldKazakhText(alias))),
  );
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

export function getSafetyReason(message: string): string | null {
  const normalized = normalize(message);
  if (EMERGENCY_WORDS.some((word) => normalized.includes(normalize(word)))) {
    return "Возможное срочное медицинское обращение";
  }
  if (HUMAN_REQUEST_PATTERNS.some((pattern) => pattern.test(normalized))) {
    return "Пациент попросил подключить человека";
  }
  return null;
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
  const serviceVocabulary = services.flatMap((service) => [service.name, ...service.aliases]);
  const normalized = normalize(message, [...serviceVocabulary, ...UNKNOWN_DENTAL_TOPICS]);
  const kazakh = isKazakhMessage(message);
  const safetyReason = getSafetyReason(message);
  if (safetyReason) {
    const humanRequested = safetyReason === "Пациент попросил подключить человека";
    return {
      text: humanRequested
        ? kazakh
          ? "Әкімшіні қосамын. Ол сізге осы чатта жауап береді."
          : "Подключаю администратора. Он ответит вам в этом чате."
        : kazakh
          ? "Хабарламаңызды әкімшіге жіберемін. Жағдайыңыз тез нашарласа немесе өміріңізге қауіп төнсе, шұғыл медициналық көмекке жүгініңіз."
          : settings.emergencyText,
      mode: "safe_fallback",
      intent: safetyReason,
      handoff: true,
    };
  }

  const service = matchService(message, services);
  if (service && !service.isActive) {
    const referral = service.referral;
    return {
      text: kazakh
        ? referral
          ? `Қазір «${service.name}» қызметін көрсетпейміз. Мына маманға жүгінуге болады: ${referral.specialistName}, ${referral.phone}.`
          : `Қазір «${service.name}» қызметін көрсетпейміз. Әкімші басқа нұсқаларды ұсынады.`
        : referral
          ? `Мы сейчас не оказываем услугу «${service.name}». Можем направить к специалисту: ${referral.specialistName}, ${referral.phone}.`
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
        ? `Бұл қызметті клиникадан таппадым. Қазір қолжетімді қызметтер: ${active.map((item) => item.name).join(", ")}. Қайсысы туралы айтып берейін?`
        : `Не нашёл эту услугу в клинике. Сейчас доступны: ${active.map((item) => item.name).join(", ")}. О какой рассказать подробнее?`,
      mode: "safe_fallback",
      intent: "Услуга не настроена",
      handoff: false,
    };
  }

  const asksBooking = BOOKING_WORDS.some((word) => normalized.includes(word));
  if (asksBooking) {
    const active = services.filter((item) => item.isActive);
    const asksHowToBook = HOW_TO_BOOK_PATTERNS.some((pattern) => pattern.test(normalized));
    if (!service && asksHowToBook) {
      return {
        text: active.length
          ? kazakh
            ? `Жазылу үшін қажетті қызметті жазыңыз. Қазір қолжетімді:\n${active.map((item) => `• ${item.name}`).join("\n")}`
            : `Чтобы записаться, напишите нужную услугу. Сейчас доступны:\n${active.map((item) => `• ${item.name}`).join("\n")}`
          : kazakh
            ? "Қазір қызметтер тізімі қолжетімсіз. Сұрауды әкімшіге жіберемін."
            : "Сейчас список услуг недоступен. Передаю запрос администратору.",
        mode: "safe_fallback",
        intent: "Выбор услуги для записи",
        handoff: active.length === 0,
      };
    }
    const bookingService =
      service ??
      active.find((item) => item.id === "service_consultation") ??
      active[0];
    if (!bookingService) {
      return {
        text: kazakh
          ? "Қазір қызметтер тізімі қолжетімсіз. Сұрауды әкімшіге жіберемін."
          : "Сейчас список услуг недоступен. Передаю запрос администратору.",
        mode: "safe_fallback",
        intent: "Запись на приём",
        handoff: true,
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
    return {
      text: slots.length
        ? kazakh
          ? `Мына бос уақыттарды ұсына аламын:\n${slots.map((slot, index) => `${index + 1}. ${slot.label}`).join("\n")}\n\nСәйкес нұсқаның нөмірін жазыңыз. Жазбаны жасамас бұрын растауыңызды сұраймын.`
          : `Могу предложить свободное время:\n${slots.map((slot, index) => `${index + 1}. ${slot.label}`).join("\n")}\n\nНапишите номер подходящего варианта. Перед созданием записи я попрошу подтверждение.`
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
    return {
      text: kazakh
        ? asksPrice
          ? `«${service.name}» қызметінің бағасы: ${price}. Бос уақытты қарап берейін бе?`
          : `Иә, «${service.name}» қызметі бар. Бағасы: ${price}. Бос уақытты қарап берейін бе?`
        : asksPrice
          ? `${service.name}: ${price}. ${service.description} Хотите подобрать свободное время?`
          : `Да, мы оказываем услугу «${service.name}». ${service.description} Стоимость: ${price}. Хотите подобрать время?`,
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
        ? "\nБағалар дәрігерге байланысты өзгеше болуы мүмкін."
        : "\nУ разных врачей цены могут отличаться."
      : "";
    return {
      text: active.length
        ? kazakh
          ? `Қазіргі бағалар:\n${active.map((item, index) => `${index + 1}. ${item.name} — ${formatPrice(item, "kk")}`).join("\n")}${note}\n\nТолығырақ білу немесе уақыт таңдау үшін қызмет атауын жазыңыз.`
          : `Актуальные цены:\n${active.map((item, index) => `${index + 1}. ${item.name} — ${formatPrice(item)}`).join("\n")}${note}\n\nНапишите название услуги, если хотите узнать подробности или подобрать время.`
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
        ? `Қазір мына қызметтер қолжетімді:\n${active.map((item, index) => `${index + 1}. ${item.name} — ${formatPrice(item, "kk")}`).join("\n")}\n\nҚайсысы туралы толығырақ айтып берейін?`
        : `Сейчас доступны:\n${active.map((item, index) => `${index + 1}. ${item.name} — ${formatPrice(item)}`).join("\n")}\n\nО какой услуге рассказать подробнее?`,
      mode: "safe_fallback",
      intent: "Список услуг",
      handoff: false,
    };
  }

  return {
    text: kazakh
      ? "Мен клиниканың виртуалды әкімшісімін. Қызметтер мен бағалар туралы айтып, қабылдауға уақыт таңдауға көмектесемін. Не білгіңіз келеді?"
      : "Я виртуальный администратор клиники. Могу рассказать об услугах и ценах или помочь выбрать время записи. Что вас интересует?",
    mode: "safe_fallback",
    intent: "Неопределённый запрос",
    handoff: false,
  };
}
