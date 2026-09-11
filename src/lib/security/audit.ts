/**
 * Security audit trail. Every non-`allow` decision lands here so the owner can
 * see in the admin panel why a conversation was handed over, and so a real
 * attack leaves a trace even when the pipeline handled it silently.
 *
 * In-memory ring buffer for the pilot; the production shape is the
 * `audit_events` table from `database/schema.sql`.
 */

import { randomUUID } from "node:crypto";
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
  return event;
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
