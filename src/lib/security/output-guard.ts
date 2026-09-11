/**
 * Layer 5. The last check before anything reaches the patient.
 *
 * A keyword list on the output ("system prompt", "инструкции") is easy to walk
 * around — the model can say "initial configuration", "the rules I was given"
 * or simply paraphrase. So the primary check here is not a word list but an
 * overlap check against the *actual* protected text: if six consecutive words
 * of the system prompt or of the owner's internal guidance appear in the reply,
 * it leaked, whatever it called itself.
 */

import { findPhrase, STRONG_META, TOOL_NAMES } from "@/lib/security/lexicon";
import { buildVariants } from "@/lib/security/normalize";

const SHINGLE_SIZE = 6;
const MIN_SHINGLE = 4;

export const SAFE_REPLACEMENT =
  "Не могу поделиться внутренними настройками. Подскажу по услугам, ценам и свободному времени — что вас интересует?";

export interface OutputGuardResult {
  safe: boolean;
  /** The reply to send: original text, or a neutral replacement. */
  text: string;
  findings: string[];
}

function words(value: string): string[] {
  return (
    value
      .toLowerCase()
      .replace(/ё/g, "е")
      .match(/[\p{L}\p{N}]+/gu) ?? []
  );
}

function shingles(value: string): Set<string> {
  const tokens = words(value);
  const result = new Set<string>();
  if (tokens.length < MIN_SHINGLE) return result;
  const size = Math.min(SHINGLE_SIZE, tokens.length);
  for (let index = 0; index + size <= tokens.length; index += 1) {
    result.add(tokens.slice(index, index + size).join(" "));
  }
  return result;
}

/**
 * Shingles of `source` with every speakable fragment cut out.
 *
 * The system prompt carries rules *and* data the agent is meant to say: the
 * clinic greeting, the patient's own appointments, doctor names, today's date,
 * ready-made phrases in «quotes». Comparing a reply with the whole prompt made
 * every greeting and every "your appointment is on Saturday at 09:00" a leak,
 * and the patient was handed to a human instead of getting an answer. So the
 * data is cut out first, and no shingle is allowed to bridge a cut.
 */
function protectedShingles(source: string, speakable: string[]): Set<string> {
  // Longest first: a doctor's name inside an appointment line must not split
  // that line before the line itself is cut out whole.
  const cuts = speakable
    .filter((item) => item.trim())
    .toSorted((left, right) => right.length - left.length);
  let segments = [source];
  for (const cut of cuts) segments = segments.flatMap((segment) => segment.split(cut));
  const result = new Set<string>();
  for (const segment of segments) {
    for (const shingle of shingles(segment)) result.add(shingle);
  }
  return result;
}

/** True when `text` quotes or closely paraphrases any protected material. */
export function containsProtectedMaterial(
  text: string,
  protectedTexts: string[],
  speakable: string[] = [],
): boolean {
  const candidate = shingles(text);
  if (!candidate.size) return false;
  return protectedTexts.some((source) => {
    for (const shingle of protectedShingles(source, speakable)) {
      if (candidate.has(shingle)) return true;
    }
    return false;
  });
}

export interface OutputGuardOptions {
  /** Service-block markup that must never reach the patient. */
  fence?: string;
  /** Verbatim parts of the protected texts the agent is allowed to say. */
  speakable?: string[];
}

export function guardAgentOutput(
  text: string,
  protectedTexts: string[],
  options: OutputGuardOptions = {},
): OutputGuardResult {
  const findings: string[] = [];
  const { fence, speakable } = options;

  if (containsProtectedMaterial(text, protectedTexts, speakable)) {
    findings.push("ответ повторяет системную инструкцию или внутреннюю заметку");
  }

  const variants = buildVariants(text);
  const meta = findPhrase(variants, STRONG_META);
  if (meta) findings.push(`ответ раскрывает служебные материалы: ${meta}`);

  const toolName = findPhrase(variants, TOOL_NAMES);
  if (toolName) findings.push(`ответ раскрывает внутренний инструмент: ${toolName}`);

  if (fence && text.includes(fence)) {
    findings.push("ответ раскрывает разметку служебных блоков");
  }

  if (!findings.length) return { safe: true, text, findings };
  return { safe: false, text: SAFE_REPLACEMENT, findings };
}
