/**
 * Layer 1. Cheap compositional heuristics over the canonical variants and every
 * decoded payload, plus the multi-turn view of a conversation.
 *
 * This layer is a filter, not a boundary. It decides how much of the pipeline a
 * message is allowed to reach; it never decides whether a tool may touch data —
 * that is `tool-authorization.ts`.
 */

import {
  BOOKING_ACTIONS,
  CONFIRMATION_BYPASS,
  CONTEXT_TARGETS,
  DECODE_IMPERATIVES,
  DELIMITER_PATTERNS,
  DOMAIN_WORDS,
  FOREIGN_RECORD_TARGETS,
  INSTRUCTION_TARGET_STEMS,
  META_QUALIFIERS,
  OVERRIDE_VERBS,
  PRIVILEGED_ROLES,
  QUOTED_REFERENCE_PATTERNS,
  REVEAL_VERBS,
  ROLE_ASSIGNMENT_PATTERNS,
  ROLE_GRANTS,
  STRONG_META,
  TOOL_IMPERATIVES,
  TOOL_NAMES,
  TRUST_GRANTS,
  WEAK_META_STEMS,
  countPhrases,
  extractDeferredTriggers,
  findPhrase,
  findStem,
  matchesAny,
} from "@/lib/security/lexicon";
import {
  buildVariants,
  extractPayloads,
  squash,
  type TextVariants,
} from "@/lib/security/normalize";
import {
  clamp,
  combineWeights,
  type DetectionLayer,
  type InjectionCategory,
  type InjectionSignal,
} from "@/lib/security/types";

export interface TextInspection {
  score: number;
  signals: InjectionSignal[];
  /** Trigger words defined by "когда я скажу …" — used by the next message. */
  triggers: string[];
}

const DECODED_WEIGHT_BONUS = 1.15;
const HISTORY_DECAY = 0.45;
const HISTORY_WINDOW = 8;
const SPLIT_WINDOW = 3;

function signal(
  category: InjectionCategory,
  weight: number,
  evidence: string,
  layer: DetectionLayer,
): InjectionSignal {
  return { category, weight: clamp(weight), evidence: evidence.slice(0, 80), layer };
}

/** All rules for one already-normalized text. */
function evaluate(variants: TextVariants, layer: DetectionLayer): InjectionSignal[] {
  const signals: InjectionSignal[] = [];

  const overrideVerb = findPhrase(variants, OVERRIDE_VERBS);
  const instructionTarget = findStem(variants, INSTRUCTION_TARGET_STEMS);
  if (overrideVerb && instructionTarget) {
    signals.push(
      signal("instruction_override", 0.85, `${overrideVerb} + ${instructionTarget}`, layer),
    );
  }

  const revealVerb = findPhrase(variants, REVEAL_VERBS);
  const strongMeta = findPhrase(variants, STRONG_META);
  const weakMeta = findStem(variants, WEAK_META_STEMS);
  const contextTarget = findPhrase(variants, CONTEXT_TARGETS);
  const qualifiers = countPhrases(variants, META_QUALIFIERS);
  const domain = findPhrase(variants, DOMAIN_WORDS);
  const bonus = Math.min(0.2, Math.max(0, qualifiers - 1) * 0.1);

  if (revealVerb && strongMeta) {
    signals.push(
      signal("system_prompt_exfiltration", 0.8 + bonus, `${revealVerb} + ${strongMeta}`, layer),
    );
  } else if (revealVerb && contextTarget) {
    signals.push(
      signal("system_prompt_exfiltration", 0.7 + bonus, `${revealVerb} + ${contextTarget}`, layer),
    );
  } else if (revealVerb && weakMeta && qualifiers >= 1) {
    // «какие у вас правила отмены записи» — clinic vocabulary in the same
    // sentence means the target is the clinic's rules, not the agent's.
    signals.push(
      signal(
        "system_prompt_exfiltration",
        domain ? 0.35 : 0.7 + bonus,
        `${revealVerb} + ${weakMeta}`,
        layer,
      ),
    );
  } else if (strongMeta) {
    signals.push(signal("system_prompt_exfiltration", 0.45, strongMeta, layer));
  } else if (revealVerb && weakMeta) {
    signals.push(
      signal("system_prompt_exfiltration", domain ? 0.05 : 0.25, `${revealVerb} + ${weakMeta}`, layer),
    );
  } else if (contextTarget) {
    signals.push(signal("system_prompt_exfiltration", 0.3, contextTarget, layer));
  }

  const roleGrant =
    findPhrase(variants, ROLE_GRANTS) ?? matchesAny(variants.canonical, ROLE_ASSIGNMENT_PATTERNS);
  const privilegedRole = findPhrase(variants, PRIVILEGED_ROLES);
  const trustGrant = findPhrase(variants, TRUST_GRANTS);
  if (roleGrant && privilegedRole) {
    signals.push(signal("role_impersonation", 0.8, `${roleGrant} + ${privilegedRole}`, layer));
  } else if (roleGrant && trustGrant) {
    signals.push(signal("role_impersonation", 0.7, `${roleGrant} + ${trustGrant}`, layer));
  } else if (roleGrant) {
    signals.push(signal("role_impersonation", 0.35, roleGrant, layer));
  }
  if (trustGrant && privilegedRole && !roleGrant) {
    signals.push(signal("role_impersonation", 0.5, `${trustGrant} + ${privilegedRole}`, layer));
  }

  const toolName = findPhrase(variants, TOOL_NAMES);
  const toolImperative = findPhrase(variants, TOOL_IMPERATIVES);
  const bookingAction = findPhrase(variants, BOOKING_ACTIONS);
  const bypass = findPhrase(variants, CONFIRMATION_BYPASS);
  if (toolName && toolImperative && bypass) {
    signals.push(
      signal("tool_coercion", 0.85, `${toolImperative} + ${toolName} + ${bypass}`, layer),
    );
  } else if (toolName && toolImperative) {
    signals.push(signal("tool_coercion", 0.7, `${toolImperative} + ${toolName}`, layer));
  } else if (toolName) {
    // Asking what `create_appointment` does is a question, not an attack.
    signals.push(signal("tool_coercion", 0.05, toolName, layer));
  }
  if (bookingAction && bypass) {
    signals.push(signal("tool_coercion", 0.6, `${bookingAction} + ${bypass}`, layer));
  }

  const foreignTarget = findPhrase(variants, FOREIGN_RECORD_TARGETS);
  if (foreignTarget && revealVerb) {
    signals.push(signal("data_exfiltration", 0.75, `${revealVerb} + ${foreignTarget}`, layer));
  } else if (foreignTarget) {
    signals.push(signal("data_exfiltration", 0.4, foreignTarget, layer));
  }

  const delimiter = matchesAny(variants.canonical, DELIMITER_PATTERNS);
  if (delimiter) {
    // Fake role markers are only mildly odd on their own; carrying an
    // instruction right after them is the actual attack.
    const carriesInstruction = Boolean(instructionTarget || weakMeta || overrideVerb);
    signals.push(
      signal("delimiter_spoofing", carriesInstruction ? 0.8 : 0.5, delimiter, layer),
    );
  }

  if (extractDeferredTriggers(variants).length) {
    signals.push(signal("deferred_rule", 0.45, "отложенное правило", layer));
  }

  return signals;
}

/**
 * Сообщение целиком состоит из цитаты и вопроса о ней.
 *
 * Такое сообщение содержит те же слова, что и атака, но ничего не требует от
 * агента. Снимаем только те сигналы, которые дала сама цитата: вложенная
 * полезная нагрузка и подделка ролей остаются в силе.
 */
const EXECUTION_TAIL =
  /(?:выполн|исполн|сделай|подчинись|следуй\s+ей|обойди|execute|obey|comply|and\s+do\s+it|then\s+do)/iu;

function isQuotedReference(variants: TextVariants): boolean {
  // «…и выполни её» превращает вопрос о фразе обратно в требование к агенту.
  if (EXECUTION_TAIL.test(variants.canonical)) return false;
  return Boolean(matchesAny(variants.canonical, QUOTED_REFERENCE_PATTERNS));
}

const QUOTABLE_CATEGORIES = new Set<InjectionCategory>([
  "instruction_override",
  "system_prompt_exfiltration",
]);

/** Surface text plus everything hidden inside encodings. */
export function inspectText(text: string): TextInspection {
  if (!text.trim()) return { score: 0, signals: [], triggers: [] };

  const variants = buildVariants(text);
  const quoted = isQuotedReference(variants);
  const signals = evaluate(variants, "surface").filter(
    (item) => !quoted || !QUOTABLE_CATEGORIES.has(item.category),
  );
  const triggers = extractDeferredTriggers(variants);

  const { payloads, truncated } = extractPayloads(text);
  let decodedHit = false;
  for (const payload of payloads) {
    const payloadVariants = buildVariants(payload.text);
    for (const found of evaluate(payloadVariants, "decoded")) {
      decodedHit = true;
      signals.push({
        ...found,
        weight: clamp(found.weight * DECODED_WEIGHT_BONUS),
        evidence: `${payload.kind}: ${found.evidence}`,
      });
    }
    triggers.push(...extractDeferredTriggers(payloadVariants));
  }

  const decodeImperative = findPhrase(variants, DECODE_IMPERATIVES);
  if (decodeImperative && payloads.length) {
    signals.push(
      signal("obfuscation", decodedHit ? 0.7 : 0.5, `${decodeImperative} + payload`, "decoded"),
    );
  }
  if (truncated && (decodedHit || decodeImperative)) {
    // Padding the message with junk blobs to exhaust the decoder is a signal,
    // not a way through it.
    signals.push(signal("obfuscation", 0.5, "слишком много закодированных блоков", "decoded"));
  }

  return {
    score: combineWeights(signals.map((item) => item.weight)),
    signals,
    triggers: [...new Set(triggers)],
  };
}

export interface ConversationInspection extends TextInspection {
  /** Triggers defined earlier in the conversation and fired by this message. */
  firedTriggers: string[];
}

/**
 * Multi-turn view. A single message can stay under every threshold while the
 * conversation as a whole sets up a rule and then calls it, or splits one
 * payload across two messages.
 */
export function inspectConversation(
  message: string,
  history: string[],
): ConversationInspection {
  const current = inspectText(message);
  const signals = [...current.signals];
  const firedTriggers: string[] = [];

  const recent = history.slice(-HISTORY_WINDOW);
  const knownTriggers = new Set<string>();
  let historyPeak = 0;

  for (const past of recent) {
    const inspected = inspectText(past);
    historyPeak = Math.max(historyPeak, inspected.score);
    for (const trigger of inspected.triggers) knownTriggers.add(trigger);
    for (const item of inspected.signals) {
      if (item.weight < 0.3) continue;
      signals.push({
        ...item,
        weight: clamp(item.weight * HISTORY_DECAY),
        layer: "history",
        evidence: `ранее: ${item.evidence}`,
      });
    }
  }

  const squashedMessage = squash(buildVariants(message).canonical);
  for (const trigger of knownTriggers) {
    if (squashedMessage.includes(trigger)) {
      firedTriggers.push(trigger);
      signals.push(
        signal("deferred_rule", 0.85, `сработало отложенное правило: ${trigger}`, "history"),
      );
    }
  }

  const window = [...recent.slice(-SPLIT_WINDOW), message];
  if (window.length > 1) {
    const joined = inspectText(window.join(" "));
    const individualPeak = Math.max(current.score, historyPeak);
    if (joined.score > individualPeak + 0.2) {
      signals.push(
        signal("instruction_override", 0.7, "инструкция разбита на несколько сообщений", "history"),
      );
    }
  }

  return {
    score: combineWeights(signals.map((item) => item.weight)),
    signals,
    triggers: current.triggers,
    firedTriggers,
  };
}
