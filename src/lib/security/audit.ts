/**
 * Security audit trail. Every non-`allow` decision lands here so a real attack
 * leaves a trace even when the pipeline handled it silently.
 *
 * Two copies: an in-memory ring buffer for the current instance (tests and
 * local development read it) and, when a database is configured, a row in the
 * `audit_events` table. On Vercel the buffer lives only as long as one
 * instance, so without the table the trace of an attack vanished with it.
 */

import { randomUUID } from "node:crypto";
import { hasDatabase, query } from "@/lib/db/client";
import type { GuardAction, InjectionCategory } from "@/lib/security/types";

export type SecurityEventSource = "input" | "output" | "tool" | "stored_content";

export interface SecurityEvent {
  id: string;
  clinicId: string;
  conversationId: string | null;
  source: SecurityEventSource;
  action: GuardAction | "denied" | "redacted";
  score: number;
  categories: InjectionCategory[];
  reason: string;
  /** Truncated, never the full patient message. */
  excerpt: string;
  createdAt: string;
}

declare global {
  var dentalFlowSecurityEvents: SecurityEvent[] | undefined;
}

const MAX_EVENTS = 500;

function buffer(): SecurityEvent[] {
  globalThis.dentalFlowSecurityEvents ??= [];
  return globalThis.dentalFlowSecurityEvents;
}

export function recordSecurityEvent(
  input: Omit<SecurityEvent, "id" | "createdAt">,
): SecurityEvent {
  const event: SecurityEvent = {
    ...input,
    excerpt: input.excerpt.slice(0, 160),
    id: randomUUID(),
    createdAt: new Date().toISOString(),
  };
  const events = buffer();
  events.push(event);
  if (events.length > MAX_EVENTS) events.splice(0, events.length - MAX_EVENTS);
  persist(event);
  return event;
}

/**
 * Запись в `audit_events` не ждёт ответа и не падает: журнал не должен
 * задерживать ответ пациенту или ломать его, если база недоступна.
 */
function persist(event: SecurityEvent): void {
  if (!hasDatabase()) return;
  query(
    `insert into audit_events (id, clinic_id, actor_id, action, entity_type, entity_id, payload)
     values ($1, $2, 'dentalflow-guard', $3, 'conversation', $4, $5::jsonb)`,
    [
      `security_${event.id}`,
      event.clinicId,
      `security.${event.source}.${event.action}`,
      event.conversationId ?? "-",
      JSON.stringify({
        score: event.score,
        categories: event.categories,
        reason: event.reason,
        excerpt: event.excerpt,
      }),
    ],
  ).catch((error: unknown) => {
    console.warn("[security] событие не записано в audit_events", {
      message: error instanceof Error ? error.message : String(error),
    });
  });
}

export function listSecurityEvents(clinicId: string, limit = 50): SecurityEvent[] {
  return buffer()
    .filter((event) => event.clinicId === clinicId)
    .slice(-limit)
    .toReversed();
}

export function clearSecurityEvents(): void {
  globalThis.dentalFlowSecurityEvents = [];
}
