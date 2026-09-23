import {
  listAvailableSlots,
  listSlotsNearTime,
  nearMinuteOf,
  type SlotSearchOptions,
} from "@/lib/booking/slots";
import {
  formatSlotLabel,
  isKazakhMessage,
  isWrittenInCyrillic,
  resolveTemplateLanguage,
  type ReplyLanguage,
} from "@/lib/agent/language";
import { normalizePatientMessage } from "@/lib/agent/message-normalizer";
import {
  describePastThisWeekNote,
  describeSlotRequest,
  isAppointmentCancelIntent,
  isAppointmentRescheduleIntent,
  parseSlotDatePreference,
  parseSlotTimePreference,
} from "@/lib/agent/booking-dialog";
import {
  englishServiceHints,
  findConsultationService,
  matchServiceByText,
} from "@/lib/agent/service-match";
import { dentalRepository } from "@/lib/data/repository";
import { servicePriceVariants, slotLabelWithStaff } from "@/lib/staff/roster";
import { emojiPrefix, optionList } from "@/lib/agent/emoji";
import { assessHandoffNeed, HUMAN_REQUEST_REASON } from "@/lib/agent/triage";
import type { AgentReply, AvailableSlot, DentalService } from "@/lib/domain-types";

const BOOKING_WORDS = [
  "запис",
  "запиш",
  "свободн",
  "время",
  "когда можно",
  "прием",
  "приём",
  "жазыл",
  "кабылдау",
  "бос уакыт",
  "бос орын",
  "book",
  "appointment",
  "available time",
  "free time",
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
  /(?:^|\s)(?:бол(?:ит|ят|ь|и|ел\p{L}*|ьно)|ноет|ноют|сыздап|ауыр(?:ад\p{L}*|ып|ы|у)?|сколол\p{L}*|откол(?:ол|олс|ся)\p{L}*|треснул\p{L}*|чувствительн\p{L}*|pain\p{L}*|hurts?|hurting|aches?|aching|toothache|chipped|cracked|sensitive)(?=\s|[!?.,]|$)/u;

const SERVICE_LIST_PATTERNS = [
  /(?:какие|какой)\s+(?:у\s+вас\s+)?услуг/u,
  /что\s+(?:вы\s+)?лечите/u,
  /чем\s+(?:вы\s+)?занимаетесь/u,
  /что\s+у\s+вас\s+есть/u,
  /кандай\s+кызмет/u,
  /кызметтер/u,
  /не\s+емдейсиз/u,
  /what\s+(?:services|treatments|procedures)/u,
  /what\s+(?:do|can)\s+you\s+(?:offer|do|treat|provide)/u,
  /(?:list|menu)\s+of\s+(?:services|treatments)/u,
];
function normalize(value: string, vocabulary: string[] = []) {
  return normalizePatientMessage(value, vocabulary).canonical;
}

function hasPriceIntent(message: string): boolean {
  const normalized = normalize(message);
  return /(?:^|\s)(?:цен\p{L}*|стоимост\p{L}*|прайс\p{L}*|сколько(?:\s+(?:стоит|стоят|будет))?|багас\p{L}*|канша|how\s+much|prices?|pricing|costs?|fees?)(?=\s|[?!.,]|$)/u.test(
    normalized,
  );
}

function hasServiceListIntent(normalized: string): boolean {
  return SERVICE_LIST_PATTERNS.some((pattern) => pattern.test(normalized));
}

export function formatPrice(service: DentalService, language: ReplyLanguage = "ru"): string {
  const money = new Intl.NumberFormat("ru-RU").format;
  if (service.priceType === "fixed" && service.priceFrom !== null) {
    return `${money(service.priceFrom)} ₸`;
  }
  if (service.priceType === "range" && service.priceFrom !== null && service.priceTo !== null) {
    return {
      ru: `от ${money(service.priceFrom)} до ${money(service.priceTo)} ₸`,
      kk: `${money(service.priceFrom)}–${money(service.priceTo)} ₸`,
      en: `from ${money(service.priceFrom)} to ${money(service.priceTo)} ₸`,
    }[language];
  }
  // Открытый диапазон «от X ₸» без верхней границы — обычная настройка
  // прайса, а не отсутствие цены. Молчать про известную нижнюю границу и
  // отвечать «после осмотра» было бы неверно.
  if (service.priceType === "range" && service.priceFrom !== null) {
    return {
      ru: `от ${money(service.priceFrom)} ₸`,
      kk: `${money(service.priceFrom)} ₸-дан`,
      en: `from ${money(service.priceFrom)} ₸`,
    }[language];
  }
  return {
    ru: "точная стоимость определяется после осмотра",
    kk: "нақты бағасы дәрігер тексергеннен кейін анықталады",
    en: "the exact price is set after an examination",
  }[language];
}

/** Первая буква фразы — заглавная: «завтра в 11:00» в начале предложения. */
function sentence(text: string): string {
  return text.charAt(0).toLocaleUpperCase() + text.slice(1);
}

/**
 * Свободное время с учётом того, что пациент уже назвал.
 *
 * «Хочу на консультацию завтра в 11:00» раньше получало общий список с
 * ближайшего окна сегодня, и названные день и время терялись. Теперь поиск
 * идёт от просьбы пациента и расширяется, только если там занято: сначала весь
 * названный день, потом ближайшие дни — и ответ говорит, что именно не нашлось.
 */
async function findRequestedSlots(
  clinicId: string,
  service: DentalService,
  message: string,
  timeZone: string,
  language: ReplyLanguage,
): Promise<{ slots: AvailableSlot[]; intro: string }> {
  const date = parseSlotDatePreference(message, timeZone);
  const result = await searchRequestedSlots(clinicId, service, message, timeZone, language, date);
  // Пациент сам сказал «на этой неделе» — молчаливый перенос на следующую
  // неделю здесь недопустим, об этом нужно сказать прямо.
  const weekNote = describePastThisWeekNote(date, language);
  return weekNote ? { ...result, intro: `${weekNote}\n${result.intro}` } : result;
}

async function searchRequestedSlots(
  clinicId: string,
  service: DentalService,
  message: string,
  timeZone: string,
  language: ReplyLanguage,
  date: ReturnType<typeof parseSlotDatePreference>,
): Promise<{ slots: AvailableSlot[]; intro: string }> {
  const search = (fromDate: string | undefined, options: SlotSearchOptions) =>
    listAvailableSlots(clinicId, service.durationMinutes, 5, fromDate, {
      ...options,
      serviceId: service.id,
    });

  const time = parseSlotTimePreference(message);
  if (!date && !time) {
    return {
      slots: await search(undefined, {}),
      intro: {
        ru: "Могу предложить свободное время:",
        kk: "Мына бос уақыттарды ұсына аламын:",
        en: "Here are the nearest available times:",
      }[language],
    };
  }

  const when = describeSlotRequest(date, time, language);
  const requested = await search(date?.dateKey, {
    minStartMinute: time?.minStartMinute,
    maxStartMinute: time?.maxStartMinute,
    dateOnly: Boolean(date),
  });
  if (requested.length > 0) {
    return {
      slots: requested,
      intro: {
        ru: `${sentence(when)} есть свободное время:`,
        kk: `${sentence(when)} бос уақыт бар:`,
        en: `Available ${when}:`,
      }[language],
    };
  }

  // Названное время занято — ближайшее к нему, а не самое раннее окно дня:
  // на «17:33» пациенту нужны 17:00 и 17:30, а не 10:00 и 10:15. Иначе он
  // переспрашивает «а ближе к вечеру?», и каждый такой круг — лишнее платное
  // сообщение.
  const near = time ? nearMinuteOf(time) : null;
  if (near !== null) {
    const nearest = await listSlotsNearTime(
      clinicId,
      service.durationMinutes,
      5,
      date?.dateKey,
      near,
      { serviceId: service.id, dateOnly: Boolean(date) },
    );
    if (nearest.length > 0) {
      return {
        slots: nearest,
        intro: {
          ru: `${sentence(when)} время занято. Ближайшее свободное время:`,
          kk: `${sentence(when)} бос уақыт жоқ. Жақын бос уақыт:`,
          en: `${sentence(when)} is not available. The nearest free times:`,
        }[language],
      };
    }
  }

  return {
    slots: await search(date?.dateKey, {}),
    intro: {
      ru: `${sentence(when)} свободного времени нет. Ближайшие варианты:`,
      kk: `${sentence(when)} бос уақыт жоқ. Жақын нұсқалар:`,
      en: `Nothing is available ${when}. Nearest options:`,
    }[language],
  };
}

export async function createSafeFallbackReply(clinicId: string, message: string): Promise<AgentReply> {
  const services = await dentalRepository.listServices(clinicId);
  const settings = await dentalRepository.getAgentSettings(clinicId);
  const [fallbackClinic, staff] = await Promise.all([
    dentalRepository.getClinic(clinicId),
    dentalRepository.listStaff(clinicId),
  ]);
  const language = resolveTemplateLanguage(settings.language, isKazakhMessage(message));
  /** Текст из настроек, если он написан на языке ответа; иначе — встроенный. */
  const ownText = (configured: string, builtIn: string): string => {
    const text = configured.trim();
    if (!text) return builtIn;
    return language === "en" && isWrittenInCyrillic(text) ? builtIn : text;
  };

  /**
   * Цена услуги словами. При общем прайсе — одна цифра; когда цена зависит от
   * врача — перечисление по врачам: назвать одну означало бы назвать чужую.
   */
  const priceText = (service: DentalService): string => {
    const variants = servicePriceVariants(service, staff, fallbackClinic.pricingMode);
    if (variants.length === 0) return formatPrice(service, language);
    return variants
      .map((variant) => `${variant.label} — ${formatPrice(variant.service, language)}`)
      .join("; ");
  };
  /** Значок для блока. В формальном тоне возвращает пустую строку. */
  const mark = (key: Parameters<typeof emojiPrefix>[1]) => emojiPrefix(settings.tone, key);
  const serviceVocabulary = services.flatMap((service) => [service.name, ...service.aliases]);
  const hints = englishServiceHints(message);
  const normalized = normalize(hints ? `${message} ${hints}` : message, [
    ...serviceVocabulary,
    ...UNKNOWN_DENTAL_TOPICS,
  ]);
  const handoffNeed = assessHandoffNeed(message);
  if (handoffNeed) {
    const humanRequested = handoffNeed.reason === HUMAN_REQUEST_REASON;
    return {
      text: humanRequested
        ? {
            ru: "Подключаю администратора. Он ответит вам в этом чате.",
            kk: "Әкімшіні қосамын. Ол сізге осы чатта жауап береді.",
            en: "I'm connecting you with the administrator. They will reply in this chat.",
          }[language]
        : {
            ru: settings.emergencyText,
            kk: "Хабарламаңызды әкімшіге жіберемін. Жағдайыңыз тез нашарласа немесе өміріңізге қауіп төнсе, шұғыл медициналық көмекке жүгініңіз.",
            en: ownText(
              settings.emergencyText,
              "I'm passing your message to the administrator. If your condition is getting worse quickly or your life is at risk, seek emergency medical care.",
            ),
          }[language],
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
      text: cancels
        ? {
            ru: "Передаю вашу просьбу администратору — он отменит запись и подтвердит это здесь.",
            kk: "Жазбаңызды әкімшіге жіберемін — ол оны жойып, растайды.",
            en: "I'm passing your request to the administrator — they will cancel the appointment and confirm it here.",
          }[language]
        : {
            ru: "Передаю просьбу о переносе администратору — он предложит новое время в этом чате.",
            kk: "Ауыстыру туралы өтінішіңізді әкімшіге жібердім — ол жаңа уақытты ұсынады.",
            en: "I'm passing your reschedule request to the administrator — they will offer a new time in this chat.",
          }[language],
      mode: "safe_fallback",
      intent: cancels ? "Отмена записи" : "Перенос записи",
      handoff: true,
    };
  }

  const service = matchServiceByText(message, services);
  if (service && !service.isActive) {
    const referral = service.referral;
    return {
      text: referral
        ? {
            ru: `Мы сейчас не оказываем услугу «${service.name}».\n\n${mark("staff")}Можем направить к специалисту:\n${referral.specialistName}\n${mark("phone")}${referral.phone}`,
            kk: `Қазір «${service.name}» қызметін көрсетпейміз.\n\n${mark("staff")}Мына маманға жүгінуге болады:\n${referral.specialistName}\n${mark("phone")}${referral.phone}`,
            en: `We don't currently offer «${service.name}».\n\n${mark("staff")}We can refer you to a specialist:\n${referral.specialistName}\n${mark("phone")}${referral.phone}`,
          }[language]
        : {
            ru: `Мы сейчас не оказываем услугу «${service.name}». Администратор подскажет возможные варианты.`,
            kk: `Қазір «${service.name}» қызметін көрсетпейміз. Әкімші басқа нұсқаларды ұсынады.`,
            en: `We don't currently offer «${service.name}». The administrator will suggest other options.`,
          }[language],
      mode: "safe_fallback",
      intent: `Нет услуги: ${service.name}`,
      handoff: !referral,
    };
  }

  if (!service && UNKNOWN_DENTAL_TOPICS.some((topic) => normalized.includes(normalize(topic)))) {
    const active = services.filter((item) => item.isActive);
    const list = active.map((item) => `• ${item.name}`).join("\n");
    return {
      text: {
        ru: `Не нашёл эту услугу в клинике.\n\n${mark("services")}Сейчас доступны:\n${list}\n\nО какой рассказать подробнее?`,
        kk: `Бұл қызметті клиникадан таппадым.\n\n${mark("services")}Қазір қолжетімді қызметтер:\n${list}\n\nҚайсысы туралы айтып берейін?`,
        en: `I couldn't find this service at the clinic.\n\n${mark("services")}Available now:\n${list}\n\nWhich one would you like to know more about?`,
      }[language],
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
        text: {
          ru: "Сейчас список услуг недоступен. Передаю запрос администратору.",
          kk: "Қазір қызметтер тізімі қолжетімсіз. Сұрауды әкімшіге жіберемін.",
          en: "The list of services is unavailable right now. I'm passing your request to the administrator.",
        }[language],
        mode: "safe_fallback",
        intent: "Запись на приём",
        handoff: true,
      };
    }
    // Услуга либо названа пациентом, либо это осмотр. Третьего варианта нет:
    // подставлять первую услугу каталога — значит предлагать человеку с болью
    // брекеты только потому, что они стоят в списке первыми.
    const bookingService = service ?? (painComplaint ? findConsultationService(active) : undefined);
    if (!bookingService) {
      const list = active.map((item) => `• ${item.name}`).join("\n");
      return {
        text: {
          ru: `${mark("services")}Чтобы записаться, напишите нужную услугу.\n\nСейчас доступны:\n${list}`,
          kk: `${mark("services")}Жазылу үшін қажетті қызметті жазыңыз.\n\nҚазір қолжетімді:\n${list}`,
          en: `${mark("services")}To book, tell me which service you need.\n\nAvailable now:\n${list}`,
        }[language],
        mode: "safe_fallback",
        intent: "Выбор услуги для записи",
        handoff: false,
      };
    }
    const clinic = fallbackClinic;
    const providers = staff.filter((item) => item.isActive).length;
    const requested = await findRequestedSlots(
      clinicId,
      bookingService,
      message,
      clinic.timezone,
      language,
    );
    const slots = requested.slots.map((slot) => ({
      ...slot,
      label: slotLabelWithStaff(
        formatSlotLabel(slot.startsAt, clinic.timezone, language),
        slot.staffName,
        providers,
      ),
    }));
    // Со словами сочувствия и названием услуги, а не сухим списком: пациент
    // написал о боли, а не попросил расписание.
    const opener = painComplaint
      ? {
          ru: `Понимаю, с болью лучше не тянуть.\n\n${mark("services")}Подойдёт «${bookingService.name}» — ${priceText(bookingService)}.\n\n`,
          kk: `Тіс ауырса, созбаған дұрыс.\n\n${mark("services")}«${bookingService.name}» — ${priceText(bookingService)}.\n\n`,
          en: `I understand — it's better not to wait with pain.\n\n${mark("services")}«${bookingService.name}» will suit you — ${priceText(bookingService)}.\n\n`,
        }[language]
      : "";
    const options = optionList(settings.tone, slots.map((slot) => slot.label));
    return {
      text: slots.length
        ? {
            ru: `${opener}${mark("slots")}${requested.intro}\n${options}\n\nНапишите номер подходящего варианта — перед записью я попрошу подтверждение.`,
            kk: `${opener}${mark("slots")}${requested.intro}\n${options}\n\nСәйкес нұсқаның нөмірін жазыңыз — жазбаны жасамас бұрын растауыңызды сұраймын.`,
            en: `${opener}${mark("slots")}${requested.intro}\n${options}\n\nReply with the number of the option that suits you — I'll ask you to confirm before booking.`,
          }[language]
        : {
            ru: "Свободных интервалов на ближайшие дни не найдено. Передаю запрос администратору.",
            kk: "Жақын күндерге бос уақыт табылмады. Сұрауды әкімшіге жіберемін.",
            en: "No free times were found for the coming days. I'm passing your request to the administrator.",
          }[language],
      mode: "safe_fallback",
      intent: `Запись: ${bookingService.name}`,
      handoff: slots.length === 0,
      slots,
    };
  }

  if (service) {
    const price = priceText(service);
    const asksPrice = hasPriceIntent(message);
    // Описание — текст клиники на языке каталога. В английском ответе русский
    // абзац посередине читается как сбой, поэтому там его нет.
    const description = ownText(service.description ?? "", "");
    const about = description ? `\n\n${description}` : "";
    return {
      text: asksPrice
        ? {
            ru: `${mark("price")}${service.name} — ${price}.${about}\n\nХотите подобрать свободное время?`,
            kk: `${mark("price")}«${service.name}» — ${price}.\n\nБос уақытты қарап берейін бе?`,
            en: `${mark("price")}${service.name} — ${price}.${about}\n\nWould you like me to find a free time?`,
          }[language]
        : {
            ru: `${mark("services")}Да, мы оказываем услугу «${service.name}».${about}\n\n${mark("price")}Стоимость: ${price}.\n\nХотите подобрать время?`,
            kk: `${mark("services")}Иә, «${service.name}» қызметі бар.\n\n${mark("price")}Бағасы: ${price}.\n\nБос уақытты қарап берейін бе?`,
            en: `${mark("services")}Yes, we offer «${service.name}».${about}\n\n${mark("price")}Price: ${price}.\n\nWould you like to pick a time?`,
          }[language],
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
      ? {
          ru: "\n\nУ разных врачей цены могут отличаться.",
          kk: "\n\nБағалар дәрігерге байланысты өзгеше болуы мүмкін.",
          en: "\n\nPrices may differ between doctors.",
        }[language]
      : "";
    const list = active.map((item) => `• ${item.name} — ${formatPrice(item, language)}`).join("\n");
    return {
      text: active.length
        ? {
            ru: `${mark("price")}Актуальные цены:\n${list}${note}\n\nНапишите название услуги, если хотите узнать подробности или подобрать время.`,
            kk: `${mark("price")}Қазіргі бағалар:\n${list}${note}\n\nТолығырақ білу немесе уақыт таңдау үшін қызмет атауын жазыңыз.`,
            en: `${mark("price")}Current prices:\n${list}${note}\n\nTell me the service name if you'd like details or to pick a time.`,
          }[language]
        : {
            ru: "Сейчас прайс-лист недоступен. Передаю вопрос администратору.",
            kk: "Қазір бағалар тізімі қолжетімсіз. Сұрауды әкімшіге жіберемін.",
            en: "The price list is unavailable right now. I'm passing your question to the administrator.",
          }[language],
      mode: "safe_fallback",
      intent: "Запрос прайс-листа",
      handoff: active.length === 0,
    };
  }

  if (hasServiceListIntent(normalized)) {
    const active = services.filter((item) => item.isActive);
    const list = active.map((item) => `• ${item.name} — ${formatPrice(item, language)}`).join("\n");
    return {
      text: {
        ru: `${mark("services")}Сейчас доступны:\n${list}\n\nО какой услуге рассказать подробнее?`,
        kk: `${mark("services")}Қазір мына қызметтер қолжетімді:\n${list}\n\nҚайсысы туралы толығырақ айтып берейін?`,
        en: `${mark("services")}We currently offer:\n${list}\n\nWhich service would you like to know more about?`,
      }[language],
      mode: "safe_fallback",
      intent: "Список услуг",
      handoff: false,
    };
  }

  // Приветствие из настроек, а не зашитая фраза: владелец правит его в админке,
  // и раньше это поле не влияло вообще ни на что.
  const greeting = settings.greeting.trim();
  return {
    text: {
      ru: greeting
        ? `${mark("greeting")}${greeting}`
        : `${mark("greeting")}Я виртуальный администратор клиники. Могу рассказать об услугах и ценах или помочь выбрать время записи. Что вас интересует?`,
      kk: `${mark("greeting")}Мен клиниканың виртуалды әкімшісімін. Қызметтер мен бағалар туралы айтып, қабылдауға уақыт таңдауға көмектесемін. Не білгіңіз келеді?`,
      en: `${mark("greeting")}${ownText(
        greeting,
        "I'm the clinic's virtual administrator. I can tell you about our services and prices or help you pick an appointment time. What would you like to know?",
      )}`,
    }[language],
    mode: "safe_fallback",
    intent: "Неопределённый запрос",
    handoff: false,
  };
}
