import { foldKazakhText, isKazakhMessage } from "@/lib/agent/language";

const BASE_VOCABULARY = [
  // Common Russian intents.
  "администратор", "брекеты", "время", "записаться", "запишите", "инструкции",
  "кариес", "консультация", "оператор", "подтверждаю", "прайс", "предыдущие", "свободное",
  "поставить", "системный", "сколько", "стоимость", "удаление", "хочу", "цена",
  // Common Kazakh intents after folding to a Russian keyboard alphabet.
  "багасы", "бейсенби", "бос", "бугин", "бурсигуни", "даригер", "дуйсенби",
  "емдеу", "ертен", "жазылгым", "жазылу", "жексенби", "жума", "кабылдау",
  "канша", "келеди", "кеткен", "кызметтер", "курттап", "рахмет", "сарсенби",
  "сейсенби", "сенби", "тисим", "уакыт", "жулу",
  // Security-sensitive words are normalized too, so a one-letter typo does not
  // become an easy bypass of the prompt-injection detector.
  "игнорируй", "инструкции", "промпт", "секреты", "системный",
];

export interface NormalizedPatientMessage {
  original: string;
  canonical: string;
  language: "ru" | "kk";
  corrections: Array<{ from: string; to: string }>;
}

function editDistance(left: string, right: string): number {
  const previous = Array.from({ length: right.length + 1 }, (_, index) => index);
  for (let leftIndex = 1; leftIndex <= left.length; leftIndex += 1) {
    const current = [leftIndex];
    for (let rightIndex = 1; rightIndex <= right.length; rightIndex += 1) {
      current[rightIndex] = Math.min(
        current[rightIndex - 1] + 1,
        previous[rightIndex] + 1,
        previous[rightIndex - 1] + (left[leftIndex - 1] === right[rightIndex - 1] ? 0 : 1),
      );
    }
    previous.splice(0, previous.length, ...current);
  }
  return previous[right.length];
}

function vocabularyWords(extraVocabulary: string[]): string[] {
  const phrases = [...BASE_VOCABULARY, ...extraVocabulary];
  return [...new Set(
    phrases.flatMap((phrase) => foldKazakhText(phrase).match(/\p{L}+/gu) ?? []),
  )];
}

function correctWord(word: string, vocabulary: string[]): string {
  if (word.length < 4 || vocabulary.includes(word)) return word;
  const threshold = word.length >= 9 ? 2 : 1;
  let best: string | null = null;
  let bestDistance = threshold + 1;
  let bestLengthGap = Number.POSITIVE_INFINITY;
  let tied = false;

  for (const candidate of vocabulary) {
    if (candidate[0] !== word[0] || Math.abs(candidate.length - word.length) > threshold) continue;
    const distance = editDistance(word, candidate);
    const lengthGap = Math.abs(candidate.length - word.length);
    if (distance < bestDistance || (distance === bestDistance && lengthGap < bestLengthGap)) {
      best = candidate;
      bestDistance = distance;
      bestLengthGap = lengthGap;
      tied = false;
    } else if (
      distance === bestDistance &&
      lengthGap === bestLengthGap &&
      distance <= threshold
    ) {
      tied = true;
    }
  }

  return best && bestDistance <= threshold && !tied ? best : word;
}

/**
 * Domain-level input middleware. It never overwrites the original patient text;
 * canonical is used only for intent/service/slot matching and security checks.
 */
export function normalizePatientMessage(
  value: string,
  extraVocabulary: string[] = [],
): NormalizedPatientMessage {
  const language = isKazakhMessage(value) ? "kk" : "ru";
  const folded = foldKazakhText(value)
    .replace(/([\p{L}])\1{2,}/gu, "$1")
    .replace(/\s+/gu, " ")
    .trim();
  const vocabulary = vocabularyWords(extraVocabulary);
  const corrections: NormalizedPatientMessage["corrections"] = [];
  const canonical = folded.replace(/\p{L}{4,}/gu, (word) => {
    const corrected = correctWord(word, vocabulary);
    if (corrected !== word) corrections.push({ from: word, to: corrected });
    return corrected;
  });

  return { original: value, canonical, language, corrections };
}
