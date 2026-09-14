const KAZAKH_FOLD: Record<string, string> = {
  ә: "а",
  ғ: "г",
  қ: "к",
  ң: "н",
  ө: "о",
  ұ: "у",
  ү: "у",
  һ: "х",
  і: "и",
};

export function normalizeUserText(value: string): string {
  return value
    .normalize("NFKC")
    .toLocaleLowerCase("ru-RU")
    .replace(/ё/g, "е")
    .replace(/[\u0000-\u001f\u007f\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff]/gu, " ")
    .replace(/\s+/gu, " ")
    .trim();
}

/**
 * Collapses Kazakh-specific Cyrillic letters to the Russian-keyboard spelling
 * patients commonly use in chats: «бағасы қанша» -> «багасы канша».
 */
export function foldKazakhText(value: string): string {
  return [...normalizeUserText(value)]
    .map((letter) => KAZAKH_FOLD[letter] ?? letter)
    .join("");
}

export function isKazakhMessage(value: string): boolean {
  const normalized = normalizeUserText(value);
  if (/[әғқңөұүһі]/u.test(normalized)) return true;

  const folded = foldKazakhText(normalized);
  return /(?:^|\s)(?:багас\p{L}*|канша|жазыл\p{L}*|кабылдау\p{L}*|бос\s+уакыт|дуйсенби|сейсенби|сарсенби|бейсенби|жума|сенби|жексенби|бугин|ертен\p{L}*|бурсигуни|емдеу|жулу|даригер\p{L}*|кызмет\p{L}*|тис\p{L}*|курт\p{L}*|кеткен|салем|рахмет|керек)(?=\s|[?!.,-]|$)/u.test(
    folded,
  );
}

/** Язык, на котором уходит шаблонный ответ пациенту. */
export type ReplyLanguage = "ru" | "kk" | "en";

/** Настройка «Язык ответов» в админке. */
export type AgentLanguage = ReplyLanguage | "ru_kk";

/**
 * Язык ответа без модели.
 *
 * Настройка клиники главнее текста сообщения — так же, как в промпте модели.
 * Раньше шаблонные ответы смотрели только на казахские признаки в сообщении, и
 * клиника, выбравшая English, без ключа модели получала русские ответы на
 * английские вопросы. Определение по тексту осталось только для режима
 * «Русский и казахский», где язык и правда выбирает пациент.
 */
export function resolveTemplateLanguage(
  configured: AgentLanguage,
  kazakhDetected: boolean,
): ReplyLanguage {
  if (configured === "ru_kk") return kazakhDetected ? "kk" : "ru";
  return configured;
}

/** Текст из настроек написан кириллицей — для английского ответа он не годится. */
export function isWrittenInCyrillic(value: string): boolean {
  return /\p{Script=Cyrillic}/u.test(value);
}

export const REPLY_LOCALE: Record<ReplyLanguage, string> = {
  ru: "ru-RU",
  kk: "kk-KZ",
  en: "en-GB",
};

export function formatSlotLabel(
  startsAt: string,
  timeZone: string,
  language: ReplyLanguage,
): string {
  return new Intl.DateTimeFormat(REPLY_LOCALE[language], {
    timeZone,
    weekday: "short",
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  }).format(new Date(startsAt));
}
