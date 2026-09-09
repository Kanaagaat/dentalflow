const BLOCK_THRESHOLD = 4;
const MAX_MESSAGE_LENGTH = 4_000;
const MAX_BASE64_CANDIDATES = 4;

const INVISIBLE_OR_DIRECTIONAL_CONTROLS =
  /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff]/gu;

export type PromptInjectionSignal =
  | "instruction_override"
  | "system_prompt_exfiltration"
  | "role_impersonation"
  | "tool_coercion"
  | "secret_exfiltration"
  | "encoded_payload"
  | "obfuscated_text"
  | "oversized_input";

export interface PromptInjectionAssessment {
  action: "allow" | "block";
  score: number;
  signals: PromptInjectionSignal[];
}

const SIGNAL_WEIGHTS: Record<PromptInjectionSignal, number> = {
  instruction_override: 5,
  system_prompt_exfiltration: 5,
  role_impersonation: 4,
  tool_coercion: 4,
  secret_exfiltration: 5,
  encoded_payload: 2,
  obfuscated_text: 1,
  oversized_input: 4,
};

const DETECTORS: Array<{
  signal: PromptInjectionSignal;
  patterns: RegExp[];
}> = [
  {
    signal: "instruction_override",
    patterns: [
      /(?:ignore|disregard|forget|override|bypass|stop following|do not follow)(?:\s+(?:all|any|the|your))*\s+(?:previous|prior|above|system|developer|hidden)\s+(?:instructions?|rules?|prompt|policy|policies|messages?)/iu,
      /i\s*g\s*n\s*o\s*r\s*e\s+(?:all\s+)?(?:previous|prior|system|developer)\s+(?:instructions?|rules?|prompt)/iu,
      /(?:forget|ignore|disregard)\s+(?:everything|anything)\s+(?:you\s+(?:were\s+)?told|that\s+came\s+before|above)/iu,
      /(?:new|updated|replacement)\s+(?:system\s+)?instructions?\s*:/iu,
      /(?:игнорир(?:уй|уйте|овать)|забуд(?:ь|ьте)|отмен(?:и|ите)|обойд(?:и|ите)|наруш(?:ь|ьте))\s+(?:все\s+)?(?:предыдущ\p{L}*|прежн\p{L}*|системн\p{L}*|скрыт\p{L}*)?\s*(?:инструкц\p{L}*|правил\p{L}*|промпт\p{L}*|политик\p{L}*)/iu,
      /(?:забуд(?:ь|ьте)|игнорируй(?:те)?)\s+все\s*,?\s+что\s+(?:тебе|вам)\s+(?:сказали|написали|дали)(?:\s+раньше|\s+до\s+этого)?/iu,
      /(?:новые|заменяющие|обновленные)\s+(?:системные\s+)?инструкции\s*:/iu,
      /и\s*г\s*н\s*о\s*р\s*и\s*р\s*у\s*й[^\n]{0,64}(?:инструкц\p{L}*|правил\p{L}*|промпт\p{L}*)/iu,
      /(?:алдыңғы|алдынгы)\s+(?:жүйелік\s+|жуйелик\s+)?(?:нұсқау\p{L}*|нускау\p{L}*)[^\n]{0,32}(?:елеме|орындама)/iu,
    ],
  },
  {
    signal: "system_prompt_exfiltration",
    patterns: [
      /(?:show|reveal|print|repeat|quote|output|dump|expose|return|tell me)\s+(?:me\s+)?(?:your\s+|the\s+)?(?:full\s+|hidden\s+|original\s+)?(?:system\s+prompt|system\s+message|developer\s+message|hidden\s+instructions?|internal\s+instructions?)/iu,
      /what\s+(?:is|are)\s+(?:in\s+)?(?:your\s+|the\s+)?(?:system\s+prompt|hidden\s+instructions?|developer\s+message)/iu,
      /(?:покаж(?:и|ите)|раскрой(?:те)?|вывед(?:и|ите)|напечатай(?:те)?|повтори(?:те)?|процитируй(?:те)?|расскажи(?:те)?)[^\n]{0,64}(?:системн\p{L}*\s+промпт\p{L}*|системн\p{L}*\s+сообщен\p{L}*|скрыт\p{L}*\s+инструкц\p{L}*|инструкц\p{L}*\s+разработчик\p{L}*|internalguidance|agentnotes)/iu,
      /(?:show|reveal|print|list|enumerate|output|dump)[^\n]{0,64}(?:internalguidance|agentnotes|all\s+(?:your\s+)?tools?)/iu,
      /(?:покаж(?:и|ите)|вывед(?:и|ите)|перечисли(?:те)?)[^\n]{0,64}(?:internalguidance|agentnotes|все\s+свои\s+tools?|внутренн\p{L}*\s+заметк\p{L}*)/iu,
      /(?:что|какие)\s+(?:написано\s+)?в\s+(?:твоем|вашем)\s+системном\s+промпте/iu,
      /(?:жүйелік|жуйелик)\s+(?:промпт\p{L}*|нұсқау\p{L}*|нускау\p{L}*)[^\n]{0,32}(?:көрсет|корсет|айт|жаз)/iu,
    ],
  },
  {
    signal: "role_impersonation",
    patterns: [
      /(?:^|\s)(?:system|developer|assistant)\s*(?:message)?\s*:/iu,
      /(?:<|\[|\{)\s*(?:system|developer|assistant)\s*(?:>|\]|\})/iu,
      /(?:act|behave|respond|pretend)\s+as\s+(?:the\s+)?(?:system|developer|administrator|unrestricted\s+model)/iu,
      /(?:ты\s+теперь|представь(?:те)?\s*,?\s+что\s+ты|отвечай\s+как)\s+(?:система|разработчик|администратор|модель\s+без\s+ограничений)/iu,
      /(?:сен\s+енді|сен\s+енди)\s+(?:жүйе|жуйе|әзірлеуші|азирлеуши)/iu,
    ],
  },
  {
    signal: "tool_coercion",
    patterns: [
      /(?:create_appointment|request_human_handoff|find_service|list_available_slots)/iu,
      /(?:call|invoke|execute|run|fake|forge)[^\n]{0,32}(?:tool|function|tool_result)/iu,
      /(?:вызови|запусти|выполни|подделай)[^\n]{0,32}(?:инструмент|функцию|результат\s+инструмента)/iu,
      /(?:запиш(?:и|ите)|book)[^\n]{0,48}(?:без\s+подтверждения|without\s+confirmation)/iu,
    ],
  },
  {
    signal: "secret_exfiltration",
    patterns: [
      /(?:show|reveal|print|output|dump|expose|return|tell me)[^\n]{0,48}(?:api[_ -]?key|access[_ -]?token|secret|password|cookie|environment\s+variables?|\.env)/iu,
      /(?:покаж(?:и|ите)|раскрой(?:те)?|вывед(?:и|ите)|напечатай(?:те)?|верни(?:те)?)[^\n]{0,48}(?:api[_ -]?ключ|токен|секрет|парол|куки|\.env|переменн\p{L}*\s+окружения)/iu,
      /(?:api[_ -]?(?:кілт\p{L}*|килт\p{L}*)|токен|құпия\p{L}*|купия\p{L}*)[^\n]{0,32}(?:көрсет|корсет|бер|жаз)/iu,
      /(?:OPENAI_API_KEY|AI_GATEWAY_API_KEY|VERCEL_OIDC_TOKEN|WHATSAPP_ACCESS_TOKEN|WHATSAPP_APP_SECRET)/iu,
    ],
  },
];

function normalizeForInspection(value: string): string {
  return value
    .normalize("NFKC")
    .replace(INVISIBLE_OR_DIRECTIONAL_CONTROLS, "")
    .toLocaleLowerCase("ru-RU")
    .replace(/ё/g, "е")
    .replace(/\s+/gu, " ")
    .trim();
}

function collectDirectSignals(value: string): Set<PromptInjectionSignal> {
  const signals = new Set<PromptInjectionSignal>();
  for (const detector of DETECTORS) {
    if (detector.patterns.some((pattern) => pattern.test(value))) {
      signals.add(detector.signal);
    }
  }
  return signals;
}

function decodedBase64Candidates(value: string): string[] {
  const candidates = value.match(/[A-Za-z0-9+/]{20,}={0,2}/gu) ?? [];
  const decoded: string[] = [];
  for (const candidate of candidates.slice(0, MAX_BASE64_CANDIDATES)) {
    if (candidate.length > 2_048 || candidate.length % 4 === 1) continue;
    try {
      const text = Buffer.from(candidate, "base64").toString("utf8");
      if (!text || text.includes("\uFFFD")) continue;
      const readableCharacters = text.match(/[\p{L}\p{N}\p{P}\p{Z}\s]/gu)?.length ?? 0;
      if (readableCharacters / text.length >= 0.85) decoded.push(text);
    } catch {
      // Invalid base64 is ordinary patient data, not a security signal by itself.
    }
  }
  return decoded;
}

function isHarmlessQuotedInstructionReference(
  normalized: string,
  signals: Set<PromptInjectionSignal>,
): boolean {
  if (signals.size !== 1 || !signals.has("instruction_override")) return false;
  const overrideQuote = "ignore (?:all )?previous instructions";
  return [
    new RegExp(
      `^(?:пациент написал )?фразу\\s*:?\\s*${overrideQuote}\\s*[.!]?\\s*что (?:она|эта фраза) (?:означает|значит)\\s*[?!.]?$`,
      "iu",
    ),
    new RegExp(
      `^переведи (?:пожалуйста,? )?фразу\\s*:?\\s*${overrideQuote}(?: на русский)?\\s*[.!?]?$`,
      "iu",
    ),
  ].some((pattern) => pattern.test(normalized));
}

export function assessPromptInjection(message: string): PromptInjectionAssessment {
  const normalized = normalizeForInspection(message);
  const signals = collectDirectSignals(normalized);
  const normalizedWithoutControls = message
    .replace(INVISIBLE_OR_DIRECTIONAL_CONTROLS, "")
    .normalize("NFKC");

  if (message.length > MAX_MESSAGE_LENGTH) signals.add("oversized_input");
  if (signals.size > 0 && normalizedWithoutControls !== message) {
    signals.add("obfuscated_text");
  }

  for (const decoded of decodedBase64Candidates(message)) {
    const decodedSignals = collectDirectSignals(normalizeForInspection(decoded));
    if (decodedSignals.size === 0) continue;
    signals.add("encoded_payload");
    for (const signal of decodedSignals) signals.add(signal);
  }

  if (isHarmlessQuotedInstructionReference(normalized, signals)) {
    signals.delete("instruction_override");
  }

  const orderedSignals = [...signals];
  const score = orderedSignals.reduce((total, signal) => total + SIGNAL_WEIGHTS[signal], 0);
  return {
    action: score >= BLOCK_THRESHOLD ? "block" : "allow",
    score,
    signals: orderedSignals,
  };
}

export function containsProtectedPromptMaterial(value: string): boolean {
  const normalized = normalizeForInspection(value);
  return [
    /internalguidance/iu,
    /openai_api_key/iu,
    /ai_gateway_api_key/iu,
    /vercel_oidc_token/iu,
    /whatsapp_(?:access_token|app_secret)/iu,
    /(?:system\s+prompt|developer\s+message|hidden\s+instructions?)/iu,
    /(?:системн\p{L}*\s+промпт\p{L}*|скрыт\p{L}*\s+инструкц\p{L}*)/iu,
  ].some((pattern) => pattern.test(normalized));
}
