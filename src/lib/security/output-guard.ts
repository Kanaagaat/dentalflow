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

/** True when `text` quotes or closely paraphrases any protected material. */
export function containsProtectedMaterial(text: string, protectedTexts: string[]): boolean {
  const candidate = shingles(text);
  if (!candidate.size) return false;
  return protectedTexts.some((source) => {
    for (const shingle of shingles(source)) {
      if (candidate.has(shingle)) return true;
    }
    return false;
  });
}

export function guardAgentOutput(
  text: string,
  protectedTexts: string[],
  fence?: string,
): OutputGuardResult {
  const findings: string[] = [];

  if (containsProtectedMaterial(text, protectedTexts)) {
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
