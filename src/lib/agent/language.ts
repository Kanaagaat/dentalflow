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

export function formatSlotLabel(
  startsAt: string,
  timeZone: string,
  language: "ru" | "kk",
): string {
  return new Intl.DateTimeFormat(language === "kk" ? "kk-KZ" : "ru-RU", {
    timeZone,
    weekday: "short",
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  }).format(new Date(startsAt));
}
