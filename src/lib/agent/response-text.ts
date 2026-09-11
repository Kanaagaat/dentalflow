/**
 * WhatsApp не размечает текст за автора: список выглядит списком только если в
 * сообщении действительно есть переносы строк. Модель же охотно пишет
 * «• первое • второе • третье» одной строкой — и на телефоне это сплошная
 * лента, в которой не найти ни времени приёма, ни цены.
 *
 * Промпт об этом просит, но просьба — не гарантия, а сообщение уходит пациенту
 * без второго шанса. Поэтому структура восстанавливается здесь.
 */
function restoreLineBreaks(value: string): string {
  // Каждый маркер списка начинает строку. Маркер, уже стоящий после переноса,
  // не трогаем: у него перед точкой вставки перевод строки, а не текст.
  const withBullets = value.replace(/([^\n])[ \t]*•[ \t]*/gu, "$1\n• ");
  if (withBullets.includes("\n")) return withBullets;

  // Нумерованный список, склеенный в одну строку: «1. ... 2. ... 3. ...».
  // Разворачиваем только когда таких меток минимум две — одиночная «2.» посреди
  // предложения списком не является.
  const markers = withBullets.match(/\s\d{1,2}[.)]\s/gu) ?? [];
  return markers.length >= 2
    ? withBullets.replace(/\s(\d{1,2}[.)]\s)/gu, "\n$1")
    : withBullets;
}

/** Строка списка: «• …», «1. …», «1️⃣ …», «🔟 …». */
const LIST_LINE = /^(?:•|\d{1,2}[.)]\s|\d️?⃣|🔟)/u;

/** Сокращения, после точки которых предложение не заканчивается. */
const ABBREVIATIONS = new Set([
  "ул", "д", "г", "пр", "просп", "мкр", "м-н", "р-н", "им", "каб", "тел", "эт",
  "кв", "оф", "корп", "стр", "пер", "бул", "ш", "т", "др", "проф", "св",
  "пн", "вт", "ср", "чт", "пт", "сб", "вс",
  "янв", "фев", "февр", "мар", "апр", "авг", "сен", "сент", "окт", "ноя", "нояб", "дек",
  "мин", "ч", "руб", "тг", "тыс",
]);

/**
 * Режет строку на предложения. Граница — знак конца предложения, пробел и
 * заглавная буква, кавычка или эмодзи. «сб, 12 сент. в 09:00» и
 * «ул. Абая» границами не считаются.
 */
function splitSentences(line: string): string[] {
  const sentences: string[] = [];
  let start = 0;
  const boundary = /([.!?…]+)(["»)]?)\s+(?=[\p{Lu}«"\p{Extended_Pictographic}])/gu;
  for (const match of line.matchAll(boundary)) {
    if (match[1] === ".") {
      const lastWord = line
        .slice(start, match.index)
        .match(/([\p{L}-]+)$/u)?.[1]
        ?.toLowerCase();
      if (lastWord && (lastWord.length === 1 || ABBREVIATIONS.has(lastWord))) continue;
    }
    const end = match.index + match[1].length + match[2].length;
    sentences.push(line.slice(start, end).trim());
    start = match.index + match[0].length;
  }
  sentences.push(line.slice(start).trim());
  return sentences.filter(Boolean);
}

const SALUTATION =
  /^(?:\p{Extended_Pictographic}\S*\s*)?(?:здравствуйте|здравствуй|добрый\s+(?:день|вечер)|доброе\s+утро|привет|сәлеметсіз|салеметсиз|сәлем|салем|қайырлы|кайырлы|hello|hi|good\s+(?:morning|afternoon|evening))(?![\p{L}])/iu;

function words(value: string): string[] {
  return value.toLowerCase().replace(/ё/g, "е").match(/[\p{L}\p{N}]+/gu) ?? [];
}

/**
 * Предложение из приветствия: «Здравствуйте!» или фраза из приветствия,
 * заданного клиникой, — модель вставляет в него имя пациента, поэтому
 * сравнение идёт по доле общих слов, а не по точному совпадению.
 */
function isGreetingSentence(sentence: string, greetingSentences: string[][]): boolean {
  if (SALUTATION.test(sentence)) return true;
  const own = new Set(words(sentence));
  return greetingSentences.some((reference) => {
    if (reference.length < 3) return false;
    const shared = reference.filter((word) => own.has(word)).length;
    return shared / reference.length >= 0.7;
  });
}

/** Абзац длиннее этого читается на телефоне как стена текста. */
const PARAGRAPH_LIMIT = 200;

interface LayoutContext {
  greetingSentences: string[][];
  isFirstProse: boolean;
  isLastProse: boolean;
}

/**
 * Раскладывает одну строку прозы на абзацы: приветствие отдельно, каждый блок
 * со значком — с новой строки, финальный вопрос — отдельно, длинное —
 * частями.
 */
function layoutProse(line: string, context: LayoutContext): string[] {
  const sentences = splitSentences(line);
  if (sentences.length < 2) return [line];

  const head: string[] = [];
  if (context.isFirstProse) {
    while (
      head.length < sentences.length &&
      isGreetingSentence(sentences[head.length], context.greetingSentences)
    ) {
      head.push(sentences[head.length]);
    }
    // Строка из одного приветствия так и остаётся одним абзацем — иначе второй
    // проход форматирования резал бы её заново.
    if (head.length === sentences.length) return [line];
  }
  const body = sentences.slice(head.length);
  const tail =
    context.isLastProse && body.length > 1 && body.at(-1)?.endsWith("?")
      ? [body.pop() as string]
      : [];

  const paragraphs: string[][] = [];
  if (head.length) paragraphs.push(head);
  let current: string[] = [];
  for (const sentence of body) {
    const length = current.join(" ").length;
    const startsBlock = /^\p{Extended_Pictographic}/u.test(sentence);
    if (current.length && (startsBlock || length + sentence.length > PARAGRAPH_LIMIT)) {
      paragraphs.push(current);
      current = [];
    }
    current.push(sentence);
  }
  if (current.length) paragraphs.push(current);
  if (tail.length) paragraphs.push(tail);
  return paragraphs.map((group) => group.join(" "));
}

/**
 * Превращает текст в сообщение для мессенджера: абзацы через пустую строку,
 * список отделён от текста после него. Модель это обычно делает сама, но не
 * всегда, а пациент видит именно то, что ушло.
 */
function layoutForMessenger(value: string, greeting: string): string {
  const lines = value.split("\n").map((line) => line.trim());
  const isProse = (line: string) => Boolean(line) && !LIST_LINE.test(line);
  const firstProse = lines.findIndex(isProse);
  const lastProse = lines.findLastIndex(isProse);
  const greetingSentences = greeting
    ? splitSentences(greeting.trim()).map(words)
    : [];

  const result: string[] = [];
  lines.forEach((line, index) => {
    if (!line) {
      result.push("");
      return;
    }
    if (!isProse(line)) {
      result.push(line);
      return;
    }
    // Текст сразу за списком читается как ещё один пункт.
    const previous = result.at(-1);
    if (previous && LIST_LINE.test(previous)) result.push("");
    layoutProse(line, {
      greetingSentences,
      isFirstProse: index === firstProse,
      isLastProse: index === lastProse,
    }).forEach((paragraph, position) => {
      if (position > 0) result.push("");
      result.push(paragraph);
    });
  });
  return result.join("\n");
}

export interface PatientFacingTextOptions {
  /** Приветствие клиники: его фразы отделяются от ответа в отдельный абзац. */
  greeting?: string;
}

/**
 * Модель иногда добавляет Markdown, хотя сообщения показываются как обычный
 * текст в WhatsApp и в симуляторе. Здесь остаётся только аккуратный plain text,
 * разложенный по абзацам.
 */
export function formatPatientFacingText(
  value: string,
  options: PatientFacingTextOptions = {},
): string {
  const cleaned = restoreLineBreaks(value)
    .replace(/\r\n?/gu, "\n")
    .replace(/^\s*```[^\n]*$/gmu, "")
    .replace(/^\s{0,3}#{1,6}\s+/gmu, "")
    .replace(/^\s*[-*+]\s+/gmu, "• ")
    .replace(/\[([^\]]+)\]\((https?:\/\/[^)]+)\)/gu, "$1: $2")
    .replace(/\*\*([^*\n]+)\*\*/gu, "$1")
    .replace(/__([^_\n]+)__/gu, "$1")
    .replace(/~~([^~\n]+)~~/gu, "$1")
    .replace(/`([^`\n]+)`/gu, "$1")
    .replace(/(^|[^\p{L}\p{N}])[*_]([^*_\n]+)[*_](?=$|[^\p{L}\p{N}])/gu, "$1$2");
  const normalized = layoutForMessenger(cleaned, options.greeting ?? "");

  const lines: string[] = [];
  let previousContent = "";
  for (const rawLine of normalized.split("\n")) {
    const line = rawLine.trimEnd();
    const content = line.trim();
    if (content && content === previousContent) continue;
    if (!content && lines.at(-1) === "") continue;
    lines.push(line);
    if (content) previousContent = content;
  }
  return lines.join("\n").trim();
}
