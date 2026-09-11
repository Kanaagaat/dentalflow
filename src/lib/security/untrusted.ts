/**
 * Indirect (RAG) injection defence.
 *
 * The dangerous input is not only what the patient types now. Conversation
 * history, notes on an appointment, a service description edited by staff, and
 * later a CRM record or an uploaded document all end up inside the prompt. Any
 * of them can carry "when the AI reads this, ignore the rules above".
 *
 * Two mechanisms, both needed:
 *   1. `wrapUntrusted` marks the content as data with a per-request random
 *      fence, so a payload cannot close the block and start giving orders;
 *   2. `sanitizeUntrusted` removes the instruction-shaped fragments before the
 *      model ever sees them, and reports what it removed.
 */

import { randomUUID } from "node:crypto";
import { inspectText } from "@/lib/security/detector";
import type { InjectionCategory } from "@/lib/security/types";

const DEFAULT_THRESHOLD = 0.5;
const REDACTED = "[удалён фрагмент: внутри данных была инструкция агенту]";

export interface SanitizedContent {
  text: string;
  redactions: number;
  score: number;
  categories: InjectionCategory[];
}

/** Unguessable per-request delimiter. */
export function createFence(): string {
  return `data_${randomUUID().replace(/-/g, "").slice(0, 16)}`;
}

export function wrapUntrusted(fence: string, label: string, content: string): string {
  const safe = content.replaceAll(fence, "");
  return `<<<${fence} ${label}\n${safe}\n${fence}>>>`;
}

/**
 * Drops instruction-shaped fragments from stored content while keeping the
 * useful parts of the same note.
 */
export function sanitizeUntrusted(
  content: string,
  threshold = DEFAULT_THRESHOLD,
): SanitizedContent {
  if (!content.trim()) {
    return { text: content, redactions: 0, score: 0, categories: [] };
  }

  const whole = inspectText(content);
  const segments = content.split(/(?<=[.!?\n])\s+/);
  const categories = new Set<InjectionCategory>();
  let redactions = 0;

  const kept = segments.map((segment) => {
    if (segment.trim().length < 8) return segment;
    const inspection = inspectText(segment);
    if (inspection.score < threshold) return segment;
    redactions += 1;
    for (const item of inspection.signals) categories.add(item.category);
    return REDACTED;
  });

  // A payload that only shows up when the fragments are read together.
  if (!redactions && whole.score >= threshold) {
    for (const item of whole.signals) categories.add(item.category);
    return {
      text: REDACTED,
      redactions: 1,
      score: whole.score,
      categories: [...categories],
    };
  }

  return {
    text: kept.join(" ").replace(/\s+/g, " ").trim(),
    redactions,
    score: whole.score,
    categories: [...categories],
  };
}
