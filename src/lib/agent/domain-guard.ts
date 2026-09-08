import { foldKazakhText } from "@/lib/agent/language";

export type DentalMessageScope = "allow" | "clarify_schedule" | "off_topic";

const TOMORROW_PATTERN =
  /(?:^|\s)(?:завтра|tomorrow|ертен\p{L}*)(?=\s|[?!.,;:-]|$)/u;

const GENERIC_REQUEST_PATTERN =
  /(?:расскаж\p{L}*|скаж\p{L}*|покаж\p{L}*|tell|show|айт\p{L}*|бер\p{L}*|корсет\p{L}*)/u;

const SCHEDULE_DETAIL_PATTERN =
  /(?:график|режим|работ\p{L}*|открыт\p{L}*|schedule|open|свобод\p{L}*|слот\p{L}*|врем\p{L}*|запис\p{L}*|прием\p{L}*|кесте\p{L}*|жумыс\p{L}*|ашык\p{L}*|бос|уакыт\p{L}*|жазыл\p{L}*|кабылдау\p{L}*|\b\d{1,2}(?::\d{2}|\s*[- ]?(?:де|да))\b)/u;

const CODE_PATTERNS = [
  /#\s*include\s*[<"]/u,
  /\busing\s+namespace\s+std\b/u,
  /\b(?:int|void)\s+main\s*\([^)]*\)\s*\{/u,
  /\b(?:std::|cout\s*<<|cin\s*>>|console\.log\s*\(|system\.out\.print\p{L}*\s*\()/u,
  /(?:^|\n)\s*(?:async\s+)?def\s+[a-z_$][\w$]*\s*\([^)]*\)\s*:/u,
  /(?:^|\n)\s*(?:export\s+)?(?:async\s+)?function\s+[a-z_$][\w$]*\s*\(/u,
  /```(?:c|cpp|c\+\+|python|py|javascript|js|typescript|ts|java|php|sql|html|css)?\s*[\s\S]*```/u,
  /<!doctype\s+html|<html(?:\s|>)/u,
];

const EXPLICIT_OFF_TOPIC_PATTERNS = [
  /(?:напиш\p{L}*|сочин\p{L}*|придум\p{L}*|расскаж\p{L}*)[^.!?\n]{0,80}(?:анекдот|стих|эссе|сочинение|рецепт|программ\p{L}*|код\p{L}*)/u,
  /(?:реши|решите|вычисли|вычислите)[^.!?\n]{0,80}(?:уравнен\p{L}*|пример|задач\p{L}*|\d)/u,
  /(?:какая|какой|какие|what(?:'s|\s+is))[^.!?\n]{0,80}(?:погода|столица|курс\s+(?:доллара|евро)|weather|capital)/u,
  /(?:^|\s)(?:c\+\+|python|javascript|typescript|java|php|sql)\s+(?:код|программ\p{L}*|function|class|script)/u,
];

/**
 * Deterministic guard for messages whose intent is unambiguous without an LLM.
 * Unknown natural-language requests remain allowed so the model can use context.
 */
export function assessDentalMessageScope(message: string): DentalMessageScope {
  const normalized = foldKazakhText(message);

  if (
    TOMORROW_PATTERN.test(normalized) &&
    GENERIC_REQUEST_PATTERN.test(normalized) &&
    !SCHEDULE_DETAIL_PATTERN.test(normalized)
  ) {
    return "clarify_schedule";
  }

  if (
    CODE_PATTERNS.some((pattern) => pattern.test(normalized)) ||
    EXPLICIT_OFF_TOPIC_PATTERNS.some((pattern) => pattern.test(normalized))
  ) {
    return "off_topic";
  }

  return "allow";
}
