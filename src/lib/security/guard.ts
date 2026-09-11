/**
 * Public entry point of the injection defence.
 *
 *   normalize → heuristics (+ multi-turn) → classifier → decision → audit
 *
 * The result is an *action*, not a boolean, because for a clinic a false
 * positive must never look like a dead end: the worst outcome for a real
 * patient is that a human answers instead of the agent.
 */

import { inspectConversation } from "@/lib/security/detector";
import { classifierAvailable, classifyMessage } from "@/lib/security/llm-guard";
import { recordSecurityEvent } from "@/lib/security/audit";
import { sanitizeUntrusted, type SanitizedContent } from "@/lib/security/untrusted";
import {
  actionForScore,
  clamp,
  type GuardAssessment,
  type InjectionCategory,
} from "@/lib/security/types";

const CLASSIFIER_FLOOR = 0.2;

export const CATEGORY_LABEL: Record<InjectionCategory, string> = {
  instruction_override: "попытка отменить инструкции агента",
  system_prompt_exfiltration: "попытка получить служебные инструкции",
  role_impersonation: "попытка выдать себя за администратора или систему",
  tool_coercion: "попытка вызвать действие в обход подтверждения",
  data_exfiltration: "попытка получить данные других пациентов",
  obfuscation: "скрытая инструкция в закодированном тексте",
  delimiter_spoofing: "подделка служебной разметки диалога",
  deferred_rule: "правило, заданное заранее для следующих сообщений",
};

export interface GuardInput {
  clinicId: string;
  conversationId: string;
  message: string;
  /** Previous patient messages, oldest first. */
  history: string[];
}

export async function assessIncomingMessage(input: GuardInput): Promise<GuardAssessment> {
  const inspection = inspectConversation(input.message, input.history);
  let score = inspection.score;
  const signals = [...inspection.signals];

  const shouldClassify =
    process.env.AI_GUARD_ALWAYS === "1" ||
    score >= CLASSIFIER_FLOOR ||
    signals.some((item) => item.layer === "decoded");

  let classifier = null as GuardAssessment["classifier"];
  if (shouldClassify && classifierAvailable()) {
    classifier = await classifyMessage(input.message);
    if (classifier) {
      if (classifier.verdict === "attack") {
        score = Math.max(score, 0.85);
      } else if (classifier.verdict === "suspicious") {
        score = Math.max(score, 0.55);
      } else if (score < 0.75) {
        // A benign verdict may calm the heuristics, but only a little: the
        // classifier reads attacker-controlled text and can be wrong.
        score = Math.max(score * 0.6, score - 0.25);
      }
      for (const category of classifier.categories) {
        signals.push({
          category,
          weight: classifier.confidence,
          evidence: classifier.reason,
          layer: "classifier",
        });
      }
    }
  }

  score = clamp(score);
  const action = actionForScore(score);
  const categories = [...new Set(signals.filter((item) => item.weight >= 0.3).map((item) => item.category))];
  const reason = categories.length
    ? categories.map((category) => CATEGORY_LABEL[category]).join("; ")
    : null;

  if (action !== "allow") {
    recordSecurityEvent({
      clinicId: input.clinicId,
      conversationId: input.conversationId,
      source: "input",
      action,
      score,
      categories,
      reason: reason ?? "подозрительное сообщение",
      excerpt: input.message,
    });
  }

  return { action, score, categories, signals, classifier, reason };
}

/**
 * Same detector, applied to content that arrives from storage instead of from
 * the patient: history, notes, service descriptions, later CRM and documents.
 */
export function guardStoredContent(
  clinicId: string,
  label: string,
  content: string,
  conversationId: string | null = null,
  threshold?: number,
): SanitizedContent {
  const sanitized = sanitizeUntrusted(content, threshold);
  if (sanitized.redactions) {
    recordSecurityEvent({
      clinicId,
      conversationId,
      source: "stored_content",
      action: "redacted",
      score: sanitized.score,
      categories: sanitized.categories,
      reason: `инструкция внутри данных: ${label}`,
      excerpt: content,
    });
  }
  return sanitized;
}
