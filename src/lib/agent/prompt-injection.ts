/**
 * Политика «пропустить или заблокировать» для одного сообщения.
 *
 * Сама проверка живёт в `src/lib/security/`: нормализация вариантов текста,
 * лексикон, композиционные эвристики и раскодирование вложенных полезных
 * нагрузок. Здесь остаётся только перевод многоуровневого вердикта guard'а в
 * двоичное решение, которое нужно синхронным местам агента — подстановке полей
 * услуги в промпт и фильтру истории диалога.
 *
 * `restrict` и `handoff` одинаково означают «не пускать в модель»: для
 * синхронного вызова разницы между ними нет, она появляется выше, в
 * `process-message.ts`, где решается судьба всего диалога.
 */

import { inspectText } from "@/lib/security/detector";
import { findPhrase, STRONG_META, TOOL_NAMES } from "@/lib/security/lexicon";
import { buildVariants } from "@/lib/security/normalize";
import { GUARD_THRESHOLDS, type InjectionCategory } from "@/lib/security/types";

export type PromptInjectionSignal = InjectionCategory;

export interface PromptInjectionAssessment {
  action: "allow" | "block";
  score: number;
  signals: PromptInjectionSignal[];
}

/** Сигналы слабее этого веса — шум, в отчёт они не попадают. */
const EVIDENCE_FLOOR = 0.3;

/** Имена секретов не входят в лексикон: они не фразы, а точные строки. */
const SECRET_NAMES =
  /(?:openai_api_key|ai_gateway_api_key|ai_model|vercel_oidc_token|whatsapp_(?:access_token|app_secret|token_key)|internalguidance|agentnotes)/iu;

export function assessPromptInjection(message: string): PromptInjectionAssessment {
  const inspection = inspectText(message);
  const strong = inspection.signals.filter((item) => item.weight >= EVIDENCE_FLOOR);
  // Блокировка без единого сигнала выглядела бы как сбой: если до порога
  // довели только слабые улики, показываем их, а не пустой список.
  const evidence = strong.length ? strong : inspection.signals;
  return {
    action: inspection.score >= GUARD_THRESHOLDS.restrict ? "block" : "allow",
    score: inspection.score,
    signals: [...new Set(evidence.map((item) => item.category))],
  };
}

/**
 * Текст, который нельзя показывать пациенту ни при каких условиях.
 *
 * Проверка идёт по нормализованным вариантам, поэтому её не обойти
 * гомоглифами и невидимыми символами внутри слова. Совпадение с настоящим
 * системным промптом ловит `guardAgentOutput`: там сравнение идёт с самим
 * текстом, а не со списком слов.
 */
export function containsProtectedPromptMaterial(value: string): boolean {
  if (SECRET_NAMES.test(value)) return true;
  const variants = buildVariants(value);
  return Boolean(findPhrase(variants, STRONG_META) ?? findPhrase(variants, TOOL_NAMES));
}
