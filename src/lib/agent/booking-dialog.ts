import type { AvailableSlot } from "@/lib/domain-types";
import { normalizePatientMessage } from "@/lib/agent/message-normalizer";

const WEEKDAY_ALIASES: Array<{ day: number; aliases: string[] }> = [
  { day: 0, aliases: ["вс", "вск", "воскресенье", "воскресенья", "жс", "жексенби"] },
  { day: 1, aliases: ["пн", "пон", "понедельник", "понедельника", "дс", "дуйсенби"] },
  { day: 2, aliases: ["вт", "вторник", "вторника", "сс", "сейсенби"] },
  { day: 3, aliases: ["ср", "среда", "среду", "среды", "сарсенби"] },
  { day: 4, aliases: ["чт", "четверг", "четверга", "бс", "бейсенби"] },
  { day: 5, aliases: ["пт", "пятница", "пятницу", "пятницы", "жм", "жума"] },
  { day: 6, aliases: ["сб", "суб", "суббота", "субботу", "субботы", "сенби"] },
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
  ];
  // Номер варианта могут прислать значком, скопировав его из списка: «1️⃣».
  const plainDigits = value.replace(/🔟/gu, "10").replace(/(\d)️?⃣/gu, "$1");
  // В WhatsApp точку с запятой часто ставят вместо двоеточия: «19;00».
  // Важно заменить её до общей чистки пунктуации, иначе «19;00» станет «19 00».
  const plainTimes = plainDigits.replace(/(?<=\d)[;.](?=\d{2}(?:\D|$))/gu, ":");
  return normalizePatientMessage(plainTimes, vocabulary).canonical
    .replace(/[,;]/gu, " ")
    .replace(/\s+/gu, " ")
    .trim();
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
  const withMinutes = value.match(/(?:^|\D)([01]?\d|2[0-3])[:.]([0-5]\d)(?=\D|$)/u);
  if (withMinutes) {
    return `${String(Number(withMinutes[1])).padStart(2, "0")}:${withMinutes[2]}`;
  }
  // Короткая запись «900»/«1900» — обычное время в мессенджере, а не
  // номер варианта: в списке всего пять пунктов, поэтому три-четыре цифры
  // можно безопасно трактовать как часы и минуты.
  const compact = value.match(/(?:^|\s)([01]?\d|2[0-3])([0-5]\d)(?=\s|$)/u);
  if (compact) {
    return `${String(Number(compact[1])).padStart(2, "0")}:${compact[2]}`;
  }
  const afterPreposition = value.match(
    /(?:^|\s)(?:в|к|сагат)\s*([01]?\d|2[0-3])(?:\s*(?:ч|час|часа|часов))?(?:-?(?:де|да|те|та|ге|ке))?(?=\s|$)/u,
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

  if (/(?:^|\s)(?:утром|на\s+утро|до\s+обеда|танертен)(?=\s|$)/u.test(value)) {
    return {
      minStartMinute: 0,
      maxStartMinute: 11 * 60 + 59,
      label: "утром",
    };
  }
  if (
    /(?:^|\s)(?:после\s+обеда|днем|на\s+день|тустен\s+кейин)(?=\s|$)/u.test(value)
  ) {
    return {
      minStartMinute: 12 * 60,
      maxStartMinute: 17 * 60 + 59,
      label: "после обеда",
    };
  }
  if (
    /(?:^|\s)(?:под\s+вечер|вечером|на\s+вечер|после\s+18|кешке)(?=\s|$)/u.test(value)
  ) {
    return {
      minStartMinute: 18 * 60,
      maxStartMinute: 23 * 60 + 59,
      label: "вечером",
    };
  }
  return null;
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
    /^(?:(вариант|номер|№)\s*)?(\d{1,2})(?:\s*-?\s*(?:й|ый|ой))?$/u,
  );
  if (!numeric) return null;
  return { index: Number(numeric[2]) - 1, explicit: Boolean(numeric[1]) };
}

function relativeDateKey(value: string, timeZone: string, now: Date): string | null {
  if (!/(?:^|\s)(?:сегодня|завтра|послезавтра|бугин|ертен|бурсигуни)(?=\s|$)/u.test(value)) return null;
  const offset = value.includes("послезавтра") || value.includes("бурсигуни")
    ? 2
    : value.includes("завтра") || value.includes("ертен")
      ? 1
      : 0;
  const target = new Date(now);
  target.setUTCDate(target.getUTCDate() + offset);
  return localDateKey(target, timeZone);
}

function textualDate(value: string): { day: number; month: number } | null {
  const match = value.match(/(?:^|\s)(\d{1,2})\s+([\p{L}]+)(?=\s|$)/u);
  if (!match) return null;
  const month = MONTH_ALIASES[match[2]];
  return month ? { day: Number(match[1]), month } : null;
}

function numericDate(value: string): { day: number; month: number } | null {
  const match = value.match(/(?:^|\s)(\d{1,2})[./-](\d{1,2})(?:[./-]\d{2,4})?(?=\s|$)/u);
  return match ? { day: Number(match[1]), month: Number(match[2]) } : null;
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
  const times = new Set(
    [...text.matchAll(CLOCK_TIME)].map((match) => `${match[1].padStart(2, "0")}:${match[2]}`),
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

export function isExplicitBookingConfirmation(message: string): boolean {
  const value = normalize(message);
  if (/(?:^|\s)(?:нет|не\s+надо|не\s+записывайте|отмена|передумал\p{L}*|жок|керек\s+емес)(?=\s|$)/u.test(value)) {
    return false;
  }
  return /(?:^|\s)(?:да|ага|ок|окей|подтверждаю|согласен|согласна|давайте|подходит|беру|верно|запишите|записывайте|иа|ия|келисемин|жарайды|болады|жазыныз)(?=\s|$)/u.test(value);
}

export function isBookingCancellation(message: string): boolean {
  const value = normalize(message);
  return /(?:^|\s)(?:нет|не\s+подходит|другой|другое|отмена|отменить|передумал\p{L}*|жок|болмайды|баска|керек\s+емес)(?=\s|$)/u.test(value);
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
  return /(?:ауыстыр\p{L}*|баска\s+(?:уакытка|кунге))/u.test(value);
}
