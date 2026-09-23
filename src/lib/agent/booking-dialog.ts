import type { AvailableSlot } from "@/lib/domain-types";
import { normalizePatientMessage } from "@/lib/agent/message-normalizer";
import { REPLY_LOCALE, type ReplyLanguage } from "@/lib/agent/language";

const WEEKDAY_ALIASES: Array<{ day: number; aliases: string[] }> = [
  { day: 0, aliases: ["вс", "вск", "воскресенье", "воскресенья", "жс", "жексенби", "sunday", "sun"] },
  { day: 1, aliases: ["пн", "пон", "понедельник", "понедельника", "дс", "дуйсенби", "monday", "mon"] },
  { day: 2, aliases: ["вт", "вторник", "вторника", "сс", "сейсенби", "tuesday", "tue", "tues"] },
  { day: 3, aliases: ["ср", "среда", "среду", "среды", "сарсенби", "wednesday", "wed"] },
  { day: 4, aliases: ["чт", "четверг", "четверга", "бс", "бейсенби", "thursday", "thu", "thurs"] },
  { day: 5, aliases: ["пт", "пятница", "пятницу", "пятницы", "жм", "жума", "friday", "fri"] },
  { day: 6, aliases: ["сб", "суб", "суббота", "субботу", "субботы", "сенби", "saturday", "sat"] },
];

const MONTH_ALIASES: Record<string, number> = {
  янв: 1,
  январь: 1,
  января: 1,
  фев: 2,
  февраль: 2,
  февраля: 2,
  мар: 3,
  март: 3,
  марта: 3,
  апр: 4,
  апрель: 4,
  апреля: 4,
  май: 5,
  мая: 5,
  июн: 6,
  июнь: 6,
  июня: 6,
  июл: 7,
  июль: 7,
  июля: 7,
  авг: 8,
  август: 8,
  августа: 8,
  сен: 9,
  сент: 9,
  сентябрь: 9,
  сентября: 9,
  окт: 10,
  октябрь: 10,
  октября: 10,
  ноя: 11,
  ноябрь: 11,
  ноября: 11,
  дек: 12,
  декабрь: 12,
  декабря: 12,
  кантар: 1,
  акпан: 2,
  наурыз: 3,
  сауир: 4,
  мамыр: 5,
  маусым: 6,
  шилде: 7,
  тамыз: 8,
  кыркуйек: 9,
  казан: 10,
  караша: 11,
  желтоксан: 12,
  january: 1,
  jan: 1,
  february: 2,
  feb: 2,
  march: 3,
  april: 4,
  apr: 4,
  may: 5,
  june: 6,
  jun: 6,
  july: 7,
  jul: 7,
  august: 8,
  aug: 8,
  september: 9,
  sept: 9,
  sep: 9,
  october: 10,
  oct: 10,
  november: 11,
  nov: 11,
  december: 12,
  dec: 12,
};

const ORDINALS: Record<string, number> = {
  первый: 0,
  первую: 0,
  первое: 0,
  второй: 1,
  вторую: 1,
  второе: 1,
  третий: 2,
  третью: 2,
  третье: 2,
  четвертый: 3,
  четвертую: 3,
  четвертое: 3,
  пятый: 4,
  пятую: 4,
  пятое: 4,
  биринши: 0,
  екинши: 1,
  ушинши: 2,
  тортинши: 3,
  бесинши: 4,
  first: 0,
  second: 1,
  third: 2,
  fourth: 3,
  fifth: 4,
};

const SLOT_SELECTION_WORDS = new Set([
  "вариант",
  "выбираю",
  "выбрал",
  "выбрала",
  "беру",
  "возьму",
  "подходит",
  "таңдаймын",
  "тандаймын",
  "аламын",
  "option",
  "choose",
  "pick",
  "take",
]);

export type SlotSelectionResult =
  | { kind: "matched"; slot: AvailableSlot }
  | { kind: "ambiguous"; slots: AvailableSlot[] }
  | { kind: "not_found" }
  | { kind: "not_selection" };

interface LocalSlotParts {
  dateKey: string;
  day: number;
  month: number;
  weekday: number;
  time: string;
}

function normalize(value: string): string {
  const vocabulary = [
    ...WEEKDAY_ALIASES.flatMap((entry) => entry.aliases),
    ...Object.keys(MONTH_ALIASES),
    ...Object.keys(ORDINALS),
    "сегодня",
    "завтра",
    "послезавтра",
    "бугин",
    "ертен",
    "бурсигуни",
    "today",
    "tomorrow",
  ];
  // Номер варианта могут прислать значком, скопировав его из списка: «1️⃣».
  const plainDigits = value.replace(/🔟/gu, "10").replace(/(\d)️?⃣/gu, "$1");
  return normalizePatientMessage(dottedTimes(plainDigits), vocabulary).canonical
    .replace(/[,;]/gu, " ")
    .replace(/\s+/gu, " ")
    .trim();
}

/**
 * «19;00» и «19.00» — время, а «15.10» — чаще дата.
 *
 * В WhatsApp время пишут через точку или точку с запятой, и раньше любая пара
 * «ЧЧ.ММ» становилась временем: «запишите на 15.10» искало приём в 15:10, а
 * названное 15 октября терялось. Пара остаётся датой, когда она похожа на дату
 * (день 1–31, месяц 01–12) и перед ней нет предлога времени — «в 15.10»
 * по-прежнему время. Минуты :00, :15, :30, :45 месяцем быть не могут, так что
 * обычная запись времени через точку не страдает.
 */
function dottedTimes(value: string): string {
  return value.replace(
    /(?<![\d.;:])(\d{1,2})([;.])(\d{2})(?![\d])/gu,
    (match, left: string, separator: string, right: string, offset: number, whole: string) => {
      // «15.10.2026» — дата с годом, её разберёт numericDate.
      if (separator === "." && /^\.\d/u.test(whole.slice(offset + match.length))) return match;
      const time = `${left}:${right}`;
      if (separator === ";") return time;
      const day = Number(left);
      const month = Number(right);
      const looksLikeDate = day >= 1 && day <= 31 && month >= 1 && month <= 12;
      const timePreposition = /(?:^|\s)(?:в|к|с|до|после|около|at|сагат)\s*$/iu.test(
        whole.slice(0, offset),
      );
      return looksLikeDate && !timePreposition ? match : time;
    },
  );
}

function localDateKey(date: Date, timeZone: string): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(date);
  const value = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return `${value.year}-${value.month}-${value.day}`;
}

function localSlotParts(slot: AvailableSlot, timeZone: string): LocalSlotParts {
  const date = new Date(slot.startsAt);
  const dateKey = localDateKey(date, timeZone);
  const [year, month, day] = dateKey.split("-").map(Number);
  const timeParts = new Intl.DateTimeFormat("en-GB", {
    timeZone,
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(date);
  const timeValue = Object.fromEntries(timeParts.map((part) => [part.type, part.value]));
  return {
    dateKey: `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`,
    day,
    month,
    weekday: new Date(Date.UTC(year, month - 1, day, 12)).getUTCDay(),
    time: `${timeValue.hour}:${timeValue.minute}`,
  };
}

function wordTokens(value: string): string[] {
  return value.replace(/[^\p{L}\p{N}:.\/-]/gu, " ").split(/\s+/u).filter(Boolean);
}

function extractWeekday(tokens: string[]): number | null {
  for (const entry of WEEKDAY_ALIASES) {
    if (entry.aliases.some((alias) => tokens.includes(alias))) return entry.day;
  }
  return null;
}

function extractTime(
  value: string,
  tokens: string[],
  hasDayCriterion: boolean,
): string | null {
  // «11:30 pm» проверяется раньше «11:30»: иначе вечерний приём стал бы утренним.
  const meridiem = value.match(
    /(?:^|\s)(?:at\s*)?(1[0-2]|0?[1-9])(?::([0-5]\d))?\s*([ap])\.?\s*m\.?(?=\s|[?!.,]|$)/u,
  );
  if (meridiem) {
    const hour = (Number(meridiem[1]) % 12) + (meridiem[3] === "p" ? 12 : 0);
    return `${String(hour).padStart(2, "0")}:${meridiem[2] ?? "00"}`;
  }
  // Только двоеточие: время через точку `dottedTimes` уже привёл к нему, а
  // оставшаяся точка — это дата «15.10», и часами она не становится.
  const withMinutes = value.match(/(?:^|\D)([01]?\d|2[0-3]):([0-5]\d)(?=\D|$)/u);
  if (withMinutes) {
    return `${String(Number(withMinutes[1])).padStart(2, "0")}:${withMinutes[2]}`;
  }
  // Короткая запись «900»/«1900» — обычное время в мессенджере, а не
  // номер варианта: в списке всего пять пунктов, поэтому три-четыре цифры
  // можно безопасно трактовать как часы и минуты. Кроме года и суммы:
  // «в 2026 году» — не 20:26, «1500 тенге» — не 15:00.
  const compact = value.match(
    /(?:^|\s)([01]?\d|2[0-3])([0-5]\d)(?=\s|$)(?!\s*(?:год\p{L}*|г(?=[\s.]|$)|тг|тенге|₸|руб\p{L}*|kzt|usd))/u,
  );
  if (compact) {
    return `${String(Number(compact[1])).padStart(2, "0")}:${compact[2]}`;
  }
  const afterPreposition = value.match(
    /(?:^|\s)(?:в|к|сагат|at)\s*([01]?\d|2[0-3])(?:\s*(?:ч|час|часа|часов|o'?clock))?(?:-?(?:де|да|те|та|ге|ке))?(?=\s|[?!.,]|$)/u,
  );
  if (afterPreposition) {
    return `${String(Number(afterPreposition[1])).padStart(2, "0")}:00`;
  }
  const kazakhPostposition = value.match(
    /(?:^|\s)([01]?\d|2[0-3])\s*-?\s*(?:де|да|те|та|ге|ке)(?=\s|$)/u,
  );
  if (kazakhPostposition) {
    return `${String(Number(kazakhPostposition[1])).padStart(2, "0")}:00`;
  }
  if (hasDayCriterion) {
    const standaloneHours = tokens
      .filter((token) => /^\d{1,2}$/u.test(token))
      .map(Number)
      .filter((hour) => hour >= 0 && hour <= 23);
    const hour = standaloneHours.at(-1);
    if (hour !== undefined) return `${String(hour).padStart(2, "0")}:00`;
  }
  return null;
}

export interface SlotTimePreference {
  /** Минуты от 00:00, включительно. */
  minStartMinute: number;
  /** Минуты от 00:00, включительно. */
  maxStartMinute: number;
  /** Естественная фраза для ответа пациенту. */
  label: string;
}

/**
 * Временное пожелание, которым нужно ограничить новый поиск слотов.
 *
 * Это отдельно от `selectOfferedSlot`: та функция ищет только среди уже
 * показанных пяти вариантов, а эта говорит, какую часть расписания надо
 * запросить заново.
 */
export function parseSlotTimePreference(message: string): SlotTimePreference | null {
  const value = normalize(message);
  const time = extractTime(value, wordTokens(value), false);
  if (time) {
    const [hour, minute] = time.split(":").map(Number);
    const exact = hour * 60 + minute;
    return { minStartMinute: exact, maxStartMinute: exact, label: `в ${time}` };
  }

  if (
    /(?:^|\s)(?:утром|на\s+утро|до\s+обеда|танертен|morning|before\s+(?:noon|lunch))(?=\s|[?!.,]|$)/u.test(value)
  ) {
    return {
      minStartMinute: 0,
      maxStartMinute: 11 * 60 + 59,
      label: "утром",
    };
  }
  if (
    /(?:^|\s)(?:после\s+обеда|днем|на\s+день|тустен\s+кейин|afternoon|after\s+(?:noon|lunch))(?=\s|[?!.,]|$)/u.test(value)
  ) {
    return {
      minStartMinute: 12 * 60,
      maxStartMinute: 17 * 60 + 59,
      label: "после обеда",
    };
  }
  if (
    /(?:^|\s)(?:под\s+вечер|вечером|на\s+вечер|после\s+18|кешке|evening|tonight)(?=\s|[?!.,]|$)/u.test(value)
  ) {
    return {
      minStartMinute: 18 * 60,
      maxStartMinute: 23 * 60 + 59,
      label: "вечером",
    };
  }
  return null;
}

export type TimeOfDay = "morning" | "afternoon" | "evening";

const TIME_OF_DAY_BOUNDS: Record<TimeOfDay, { minStartMinute: number; maxStartMinute: number }> = {
  morning: { minStartMinute: 0, maxStartMinute: 11 * 60 + 59 },
  afternoon: { minStartMinute: 12 * 60, maxStartMinute: 17 * 60 + 59 },
  evening: { minStartMinute: 18 * 60, maxStartMinute: 23 * 60 + 59 },
};

/**
 * Границы времени для поиска слотов по запросу модели.
 *
 * Модель заполняет необязательные поля инструмента заглушками: живой прогон
 * показал `preferredTime: "00:00"` и `timeOfDay: "morning"` на фразе, где
 * время не называлось вовсе. Поиск честно искал приём ровно в полночь, ничего
 * не находил, и пациент слышал «свободного времени нет» при пустом расписании.
 *
 * Поэтому первым источником служат слова самого пациента: если он назвал время
 * или часть дня, граница берётся из его сообщения. Значения модели остаются
 * запасным вариантом — «вечером» могло прозвучать репликой раньше. Полночь —
 * заглушка (в полночь стоматологии не принимают), и вызов с ней считается
 * заполненным наугад целиком: `timeOfDay` рядом с ней тоже не выбор пациента,
 * а без этого каждый такой поиск показывал бы одно утро.
 */
export function resolveSlotTimeBounds(
  latestPatientMessage: string,
  preferredTime?: string | null,
  timeOfDay?: TimeOfDay | null,
): { minStartMinute?: number; maxStartMinute?: number } {
  const spoken = parseSlotTimePreference(latestPatientMessage);
  if (spoken) {
    return { minStartMinute: spoken.minStartMinute, maxStartMinute: spoken.maxStartMinute };
  }
  const time = preferredTime?.trim() ?? "";
  if (time === "00:00") return {};
  const exact = time.match(/^([01]\d|2[0-3]):([0-5]\d)$/u);
  if (exact) {
    const minute = Number(exact[1]) * 60 + Number(exact[2]);
    return { minStartMinute: minute, maxStartMinute: minute };
  }
  return timeOfDay ? { ...TIME_OF_DAY_BOUNDS[timeOfDay] } : {};
}

function indexFromMessage(value: string): { index: number; explicit: boolean } | null {
  const tokens = wordTokens(value);
  for (const [word, index] of Object.entries(ORDINALS)) {
    if (
      tokens.includes(word) &&
      (tokens.length === 1 || tokens.some((token) => SLOT_SELECTION_WORDS.has(token)))
    ) {
      return { index, explicit: true };
    }
  }
  const numeric = value.match(
    /^(?:(вариант|номер|№|option|number)\s*)?(\d{1,2})(?:\s*-?\s*(?:й|ый|ой))?$/u,
  );
  if (!numeric) return null;
  return { index: Number(numeric[2]) - 1, explicit: Boolean(numeric[1]) };
}

/** «сегодня» — 0, «завтра» — 1, «послезавтра» — 2. */
function relativeDayOffset(value: string): number | null {
  if (
    !/(?:^|\s)(?:сегодня|завтра|послезавтра|бугин|ертен|бурсигуни|today|tomorrow)(?=\s|[?!.,]|$)/u.test(value)
  ) {
    return null;
  }
  if (/послезавтра|бурсигуни|day\s+after\s+tomorrow/u.test(value)) return 2;
  return /завтра|ертен|tomorrow/u.test(value) ? 1 : 0;
}

function shiftDateKey(now: Date, days: number, timeZone: string): string {
  const target = new Date(now);
  target.setUTCDate(target.getUTCDate() + days);
  return localDateKey(target, timeZone);
}

function relativeDateKey(value: string, timeZone: string, now: Date): string | null {
  const offset = relativeDayOffset(value);
  return offset === null ? null : shiftDateKey(now, offset, timeZone);
}

function textualDate(value: string): { day: number; month: number } | null {
  // «15 сентября», «15th of September» и английское «September 15».
  const dayFirst = value.match(
    /(?:^|\s)(\d{1,2})(?:st|nd|rd|th)?\s+(?:of\s+)?([\p{L}]+)(?=\s|[?!.,]|$)/u,
  );
  const dayFirstMonth = dayFirst ? MONTH_ALIASES[dayFirst[2]] : undefined;
  if (dayFirst && dayFirstMonth) return { day: Number(dayFirst[1]), month: dayFirstMonth };
  const monthFirst = value.match(
    /(?:^|\s)([a-z]+)\s+(\d{1,2})(?:st|nd|rd|th)?(?=\s|[?!.,]|$)/u,
  );
  const monthFirstMonth = monthFirst ? MONTH_ALIASES[monthFirst[1]] : undefined;
  return monthFirst && monthFirstMonth
    ? { day: Number(monthFirst[2]), month: monthFirstMonth }
    : null;
}

function numericDate(value: string): { day: number; month: number } | null {
  const match = value.match(/(?:^|\s)(\d{1,2})[./-](\d{1,2})(?:[./-]\d{2,4})?(?=\s|[?!,]|$)/u);
  return match ? { day: Number(match[1]), month: Number(match[2]) } : null;
}

export interface SlotDatePreference {
  /** День по календарю клиники: `2026-09-15`. */
  dateKey: string;
  /** 0, 1, 2 — если пациент сказал «сегодня», «завтра», «послезавтра». */
  relativeDays: number | null;
  /**
   * Пациент явно сказал «на этой неделе», но названный день недели там уже
   * прошёл, и подобранная дата молча сдвинута на следующую неделю.
   */
  pastThisWeek?: boolean;
}

const THIS_WEEK_PATTERN = /(?:на\s+этой\s+неделе|этой\s+неделе|осы\s+аптада|this\s+week)/u;

/**
 * День, который пациент назвал в сообщении, — «завтра», «в пятницу»,
 * «15 сентября».
 *
 * Нужен для первого же сообщения: «хочу на консультацию завтра в 11» раньше
 * получало общий список с ближайшего свободного времени сегодня, и пациенту
 * приходилось заново называть день, который он уже назвал. Названный без года
 * прошедший день относится к следующему году; день недели — к ближайшему такому
 * дню, считая сегодняшний.
 */
export function parseSlotDatePreference(
  message: string,
  timeZone: string,
  now = new Date(),
): SlotDatePreference | null {
  const value = normalize(message);
  const relativeDays = relativeDayOffset(value);
  if (relativeDays !== null) {
    return { dateKey: shiftDateKey(now, relativeDays, timeZone), relativeDays };
  }

  const today = localDateKey(now, timeZone);
  const written = textualDate(value) ?? numericDate(value);
  if (written) {
    const year = Number(today.slice(0, 4));
    for (const candidateYear of [year, year + 1]) {
      const date = new Date(Date.UTC(candidateYear, written.month - 1, written.day, 12));
      if (date.getUTCMonth() !== written.month - 1 || date.getUTCDate() !== written.day) {
        return null;
      }
      const dateKey = date.toISOString().slice(0, 10);
      if (dateKey >= today) return { dateKey, relativeDays: null };
    }
    return null;
  }

  const weekday = extractWeekday(wordTokens(value));
  if (weekday === null) return null;
  const todayWeekday = new Date(`${today}T12:00:00Z`).getUTCDay();
  const offset = (weekday - todayWeekday + 7) % 7;
  // offset > 0, начиная с todayWeekday, покрывает и сегодняшний день недели
  // (offset === 0), и любой день до конца этой недели. Меньше нуля не
  // бывает: если названный день недели уже был на этой неделе, ближайшее
  // будущее вхождение — только следующая неделя, то есть weekday < todayWeekday.
  const pastThisWeek = weekday < todayWeekday && THIS_WEEK_PATTERN.test(value);
  return {
    dateKey: shiftDateKey(now, offset, timeZone),
    relativeDays: null,
    ...(pastThisWeek ? { pastThisWeek: true } : {}),
  };
}

const PAST_THIS_WEEK_NOTE: Record<ReplyLanguage, (when: string) => string> = {
  ru: (when) => `Этот день на этой неделе уже прошёл, ближайший вариант — ${when}.`,
  kk: (when) => `Бұл күн осы аптада өтіп кетті, жақын нұсқа — ${when}.`,
  en: (when) => `That day has already passed this week — the nearest option is ${when}.`,
};

/**
 * Пояснение к молчаливому переносу дня на следующую неделю.
 *
 * Пациент, который сам сказал «на этой неделе», должен увидеть, что названный
 * день там уже прошёл, а не решить, что агент просто подобрал дату сам.
 */
export function describePastThisWeekNote(
  date: SlotDatePreference | null,
  language: ReplyLanguage,
): string {
  if (!date || !date.pastThisWeek) return "";
  return PAST_THIS_WEEK_NOTE[language](describeDay(date, language));
}

const RELATIVE_DAY_WORDS: Record<ReplyLanguage, string[]> = {
  ru: ["сегодня", "завтра", "послезавтра"],
  kk: ["бүгін", "ертең", "бүрсігүні"],
  en: ["today", "tomorrow", "the day after tomorrow"],
};

function describeDay(date: SlotDatePreference, language: ReplyLanguage): string {
  if (date.relativeDays !== null) return RELATIVE_DAY_WORDS[language][date.relativeDays];
  const noon = new Date(`${date.dateKey}T12:00:00Z`);
  if (language === "en") {
    const label = new Intl.DateTimeFormat(REPLY_LOCALE.en, {
      timeZone: "UTC",
      weekday: "long",
      day: "numeric",
      month: "long",
    }).format(noon);
    return `on ${label}`;
  }
  return new Intl.DateTimeFormat(REPLY_LOCALE[language], {
    timeZone: "UTC",
    day: "numeric",
    month: "long",
  }).format(noon);
}

function describeTime(time: SlotTimePreference, language: ReplyLanguage): string {
  if (time.minStartMinute === time.maxStartMinute) {
    const clock = `${String(Math.floor(time.minStartMinute / 60)).padStart(2, "0")}:${String(
      time.minStartMinute % 60,
    ).padStart(2, "0")}`;
    return { ru: `в ${clock}`, kk: `сағат ${clock}`, en: `at ${clock}` }[language];
  }
  if (time.maxStartMinute < 12 * 60) {
    return { ru: "утром", kk: "таңертең", en: "in the morning" }[language];
  }
  if (time.minStartMinute >= 18 * 60) {
    return { ru: "вечером", kk: "кешке", en: "in the evening" }[language];
  }
  return { ru: "после обеда", kk: "түстен кейін", en: "in the afternoon" }[language];
}

/**
 * Названное пациентом время словами на языке ответа: «завтра в 11:00»,
 * «15 қыркүйек таңертең», «on Tuesday 15 September at 11:00».
 */
export function describeSlotRequest(
  date: SlotDatePreference | null,
  time: SlotTimePreference | null,
  language: ReplyLanguage,
): string {
  return [date ? describeDay(date, language) : "", time ? describeTime(time, language) : ""]
    .filter(Boolean)
    .join(" ");
}

function chronological(slots: AvailableSlot[]): AvailableSlot[] {
  return slots.toSorted((left, right) => left.startsAt.localeCompare(right.startsAt));
}

export function selectOfferedSlot(
  message: string,
  slots: AvailableSlot[],
  timeZone: string,
  now = new Date(),
): SlotSelectionResult {
  if (slots.length === 0) return { kind: "not_found" };
  const value = normalize(message);
  const tokens = wordTokens(value);

  const exactIso = slots.find((slot) => value.includes(slot.startsAt.toLocaleLowerCase()));
  if (exactIso) return { kind: "matched", slot: exactIso };

  const exactLabel = slots.find((slot) => value === normalize(slot.label));
  if (exactLabel) return { kind: "matched", slot: exactLabel };

  // «Давайте на самое позднее» — выбор края списка, а не нового времени:
  // варианты всегда идут по порядку, ранние сверху.
  if (/(?:^|\s)(?:самое|самый|самую|самым)\s+(?:позднее|поздний|позднюю|последнее|последний|последнюю)(?=\s|[!?.]|$)|(?:^|\s)the\s+latest(?=\s|[!?.]|$)/u.test(value)) {
    return { kind: "matched", slot: chronological(slots).at(-1) as AvailableSlot };
  }
  if (/(?:^|\s)(?:самое|самый|самую|самым)\s+(?:раннее|ранний|раннюю|ближайшее|ближайший|ближайшую)(?=\s|[!?.]|$)|(?:^|\s)the\s+earliest(?=\s|[!?.]|$)/u.test(value)) {
    return { kind: "matched", slot: chronological(slots)[0] };
  }

  const indexSelection = indexFromMessage(value);
  if (indexSelection && slots[indexSelection.index]) {
    return { kind: "matched", slot: slots[indexSelection.index] };
  }
  if (indexSelection?.explicit) return { kind: "not_found" };

  const weekday = extractWeekday(tokens);
  const relativeDate = relativeDateKey(value, timeZone, now);
  const writtenDate = textualDate(value) ?? numericDate(value);
  const hasDayCriterion = weekday !== null || relativeDate !== null || writtenDate !== null;
  const time = extractTime(value, tokens, hasDayCriterion);

  if (!hasDayCriterion && !time) {
    if (indexSelection) return { kind: "not_found" };
    return { kind: "not_selection" };
  }

  const matches = slots.filter((slot) => {
    const parts = localSlotParts(slot, timeZone);
    if (weekday !== null && parts.weekday !== weekday) return false;
    if (relativeDate !== null && parts.dateKey !== relativeDate) return false;
    if (writtenDate && (parts.day !== writtenDate.day || parts.month !== writtenDate.month)) {
      return false;
    }
    return !time || parts.time === time;
  });

  if (matches.length === 1) return { kind: "matched", slot: matches[0] };
  if (matches.length > 1) return { kind: "ambiguous", slots: matches };
  return { kind: "not_found" };
}

const CLOCK_TIME = /(?<!\d)([01]?\d|2[0-3]):([0-5]\d)(?!\d)/gu;

/**
 * Слот, который агент сам предложил в своей реплике.
 *
 * Модель часто называет одно ближайшее время и сразу спрашивает
 * «Подтверждаете?», хотя в черновике лежат все варианты из
 * list_available_slots. Без этой проверки «да» пациента натыкалось на
 * «сначала выберите вариант» и второй вопрос о том же самом.
 *
 * Слот находится, только если в реплике названо ровно одно время и оно есть
 * среди предложенных. Реплика с несколькими временами — это список, и «да»
 * в ответ на неё ничего не выбирает.
 */
export function findSlotProposedInText(
  text: string,
  slots: AvailableSlot[],
  timeZone: string,
  now = new Date(),
): AvailableSlot | null {
  // Считаются только времена из предложенных вариантов. В ответе о переносе
  // рядом с новым временем стоит и текущая запись («сейчас — 17:00, свободно
  // 18:00»), и раньше два времени в тексте означали «список»: «да» пациента
  // натыкалось на «сначала выберите вариант», и перенос стоил лишних
  // сообщений — а каждое сообщение клинике платное.
  const offered = new Set(slots.map((slot) => localSlotParts(slot, timeZone).time));
  const times = new Set(
    [...text.matchAll(CLOCK_TIME)]
      .map((match) => `${match[1].padStart(2, "0")}:${match[2]}`)
      .filter((time) => offered.has(time)),
  );
  if (times.size !== 1) return null;
  const [time] = times;
  const candidates = slots.filter((slot) => localSlotParts(slot, timeZone).time === time);
  if (candidates.length <= 1) return candidates[0] ?? null;

  // Одно время у двух врачей или в разные дни: решают имя врача и дата.
  const lowered = text.toLowerCase();
  const byStaff = candidates.filter((slot) => {
    const name = slot.staffName?.split(",")[0]?.trim().toLowerCase();
    return Boolean(name) && lowered.includes(name as string);
  });
  if (byStaff.length === 1) return byStaff[0];
  const selection = selectOfferedSlot(text, byStaff.length ? byStaff : candidates, timeZone, now);
  return selection.kind === "matched" ? selection.slot : null;
}

/**
 * Слово согласия с «не» перед ним — отказ, а не согласие.
 *
 * Список согласий ищет слово целиком, и «Не согласен», «не верно», «не ок»
 * находили в нём «согласен», «верно», «ок»: пациент отказывался, а в ответ
 * получал «Запись подтверждена». Между «не» и словом допускается одно слово —
 * «не очень подходит», «не совсем устраивает».
 */
const NEGATED_CONFIRMATION =
  /(?:^|\s)не\s+(?:\p{L}+\s+)?(?:ок|окей|подтверждаю|согласен|согласна|согласны|подходит|устраивает|беру|верно|запишите|записывайте)(?=\s|[!?.]|$)/u;

/**
 * Пациент ещё не решил: «давайте я подумаю», «ок, подумаю», «пока не знаю».
 *
 * Такая фраза часто содержит слово-согласие («давайте», «ок»), и без этой
 * проверки нерешённость превращалась в созданную запись.
 */
const HESITATION =
  /(?:^|\s)(?:подума\p{L}*|обдума\p{L}*|не\s+знаю|не\s+уверен\p{L}*|сомнева\p{L}*|пока\s+нет|не\s+сейчас|подожд\p{L}*|погод\p{L}*|посоветуюсь|ойлан\p{L}*|let\s+me\s+think|think\s+about\s+it|not\s+sure|not\s+now)(?=\s|[!?.]|$)/u;

const EXPLICIT_REFUSAL =
  /(?:^|\s)(?:нет|не\s+надо|не\s+записывайте|отмена|передумал\p{L}*|жок|керек\s+емес|no|nope|don'?t|do\s+not|cancel)(?=\s|[!.]|$)/u;

/** Пациент сомневается и пока не готов подтверждать запись. */
export function isBookingHesitation(message: string): boolean {
  return HESITATION.test(normalize(message));
}

/**
 * Отказ или сомнение — всё, что не даёт права создать запись, даже если в
 * сообщении встречается слово согласия. Общая проверка для детерминированного
 * сценария и для инструментов модели: раньше у них были разные списки, и
 * «не устраивает» одна проверка считала отказом, а другая — согласием.
 */
export function declinesOrHesitates(message: string): boolean {
  const value = normalize(message);
  return EXPLICIT_REFUSAL.test(value) || NEGATED_CONFIRMATION.test(value) || HESITATION.test(value);
}

export function isExplicitBookingConfirmation(message: string): boolean {
  if (declinesOrHesitates(message)) return false;
  const value = normalize(message);
  return /(?:^|\s)(?:да|ага|ок|окей|подтверждаю|согласен|согласна|давайте|подходит|беру|верно|запишите|записывайте|не\s+против|иа|ия|келисемин|жарайды|болады|жазыныз|yes|yeah|yep|ok|okay|sure|confirm|confirmed|correct|book\s+it|go\s+ahead)(?=\s|[!.]|$)/u.test(value);
}

export function isBookingCancellation(message: string): boolean {
  const value = normalize(message);
  if (NEGATED_CONFIRMATION.test(value)) return true;
  return /(?:^|\s)(?:нет|не\s+подходит|другой|другое|отмена|отменить|передумал\p{L}*|жок|болмайды|баска|керек\s+емес|no|nope|another|other|different|cancel|doesn'?t\s+work)(?=\s|[!.]|$)/u.test(value);
}

/**
 * Пациент просит отменить уже созданную запись.
 *
 * Отличается от `isBookingCancellation`: та отвечает на вопрос «отказывается ли
 * пациент от предложенного слота», а эта — «просит ли он отменить приём,
 * который уже стоит в календаре». Одно слово «нет» здесь не подходит: отменять
 * приём по нему нельзя.
 */
export function isAppointmentCancelIntent(message: string): boolean {
  const value = normalize(message);
  if (/(?:отмен|аннулир)\p{L}*\s+(?:мою\s+|свою\s+)?(?:запис\p{L}*|прием|приём|визит\p{L}*)/u.test(value)) {
    return true;
  }
  if (/(?:запис\p{L}*|прием|приём|визит\p{L}*)\s+(?:надо\s+|нужно\s+)?отмен\p{L}*/u.test(value)) {
    return true;
  }
  if (/(?:не\s+смогу|не\s+получится|не\s+могу)\s+(?:прийти|подойти|приехать|быть)/u.test(value)) {
    return true;
  }
  if (/(?:^|\s)не\s+приду(?=\s|[!?.,]|$)/u.test(value)) return true;
  if (/cancel\s+(?:my\s+|the\s+|our\s+)?(?:appointment|booking|visit)/u.test(value)) return true;
  if (/(?:can'?t|cannot|won'?t\s+be\s+able\s+to)\s+(?:come|make\s+it|attend)/u.test(value)) return true;
  return /(?:бас\s+тарт\p{L}*|бара\s+алмаймын|келе\s+алмаймын)/u.test(value);
}

/** Пациент просит перенести приём на другое время. */
export function isAppointmentRescheduleIntent(message: string): boolean {
  const value = normalize(message);
  if (/(?:перенес\p{L}*|перенест\p{L}*|перезапиш\p{L}*|перезапис\p{L}*|сдвин\p{L}*)/u.test(value)) {
    return true;
  }
  if (/(?:поменя\p{L}*|измен\p{L}*|друг\p{L}*)\s+(?:время|день|дату|дат\p{L}*)/u.test(value)) {
    return true;
  }
  if (/на\s+друг\p{L}*\s+(?:время|день|дату)/u.test(value)) return true;
  if (/(?:reschedul\p{L}*|(?:move|change|shift)\s+(?:my\s+|the\s+)?(?:appointment|booking|visit|time|date))/u.test(value)) {
    return true;
  }
  return /(?:ауыстыр\p{L}*|баска\s+(?:уакытка|кунге))/u.test(value);
}
