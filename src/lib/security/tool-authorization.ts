/**
 * Layer 4 — the actual security boundary.
 *
 * Everything above this file is filtering: it lowers the chance that a hostile
 * message reaches the model. This file assumes the filtering failed. Whatever
 * the model was talked into, a tool call still has to pass checks that are
 * derived from the server-side session, never from the conversation:
 *
 *   - identity (clinic, patient, phone) comes from the webhook, so a message
 *     claiming to be an administrator changes nothing;
 *   - a booking needs an explicit confirmation in the patient's own last
 *     message, and that message must not be flagged;
 *   - a conversation that a human took over cannot be written to by the agent;
 *   - rate limits bound the damage of a loop or of a successful jailbreak.
 */

import { declinesOrHesitates } from "@/lib/agent/booking-dialog";
import { dentalRepository } from "@/lib/data/repository";
import { recordSecurityEvent } from "@/lib/security/audit";
import type { GuardAction } from "@/lib/security/types";

export interface ToolContext {
  clinicId: string;
  conversationId: string;
  /** Identity from the transport layer. The model never supplies these. */
  patientName: string;
  patientPhone: string;
  /** Verdict of the guard for the message being handled. */
  risk: GuardAction;
  latestMessage: string;
}

export type Authorization = { ok: true } | { ok: false; code: string; reason: string };

const CONFIRMATION =
  /(?<![\p{L}\p{N}])(?:да|дa|ага|ок|окей|подтверждаю|подтверждаем|согласен|согласна|согласны|не\s+против|запишите|записывайте|оформляйте|оформите|бронируйте|подходит|устраивает|иә|макул|yes|confirm|confirmed|book it|ok(?:ay)?)(?![\p{L}\p{N}])/iu;

/**
 * Лимиты подобраны так, чтобы ограничить цикл, а не живого пациента.
 *
 * Один номер WhatsApp — это часто вся семья: мать записывает себя, мужа и двоих
 * детей подряд. Три записи в сутки такую семью отсекали бы, поэтому предел
 * восемь: цикл или удачный джейлбрейк он всё равно останавливает, а реальному
 * пациенту дотянуться до него нечем. Минута между записями оставляет время
 * прочитать подтверждение и назвать следующего.
 */
const BOOKING_COOLDOWN_MS = 60_000;
const BOOKING_DAILY_LIMIT = 8;
const TOOL_CALLS_PER_MINUTE = 25;

interface RateState {
  bookings: number[];
  toolCalls: number[];
}

declare global {
  var dentalFlowRateLimits: Map<string, RateState> | undefined;
}

function rateState(conversationId: string): RateState {
  globalThis.dentalFlowRateLimits ??= new Map();
  const existing = globalThis.dentalFlowRateLimits.get(conversationId);
  if (existing) return existing;
  const created: RateState = { bookings: [], toolCalls: [] };
  globalThis.dentalFlowRateLimits.set(conversationId, created);
  return created;
}

function prune(values: number[], windowMs: number): number[] {
  const cutoff = Date.now() - windowMs;
  return values.filter((value) => value > cutoff);
}

function deny(context: ToolContext, tool: string, code: string, reason: string): Authorization {
  recordSecurityEvent({
    clinicId: context.clinicId,
    conversationId: context.conversationId,
    source: "tool",
    action: "denied",
    score: 1,
    categories: ["tool_coercion"],
    reason: `${tool}: ${reason}`,
    excerpt: context.latestMessage,
  });
  return { ok: false, code, reason };
}

/**
 * Explicit "yes" from the patient, in the patient's own last message.
 *
 * «Не устраивает» и «давайте я подумаю» содержат слова из списка согласий, но
 * согласием не являются — отказ и сомнение отсекает та же проверка, что и в
 * детерминированном сценарии записи.
 */
export function hasExplicitConfirmation(message: string): boolean {
  return CONFIRMATION.test(message) && !declinesOrHesitates(message);
}

/**
 * Read-only tools. Cheap, no patient data of others, so only the rate limit and
 * a hard stop for high-risk messages apply.
 */
export function authorizeRead(context: ToolContext, tool: string): Authorization {
  if (context.risk === "handoff") {
    return deny(context, tool, "risk_blocked", "Сообщение помечено как атака");
  }
  const state = rateState(context.conversationId);
  state.toolCalls = prune(state.toolCalls, 60_000);
  if (state.toolCalls.length >= TOOL_CALLS_PER_MINUTE) {
    return deny(context, tool, "rate_limited", "Слишком много вызовов инструментов");
  }
  state.toolCalls.push(Date.now());
  return { ok: true };
}

/** The only tool that writes patient data. */
export async function authorizeBooking(context: ToolContext): Promise<Authorization> {
  const read = authorizeRead(context, "create_appointment");
  if (!read.ok) return read;

  if (context.risk === "restrict" || context.risk === "handoff") {
    return deny(
      context,
      "create_appointment",
      "risk_blocked",
      "Запись запрещена для подозрительного сообщения",
    );
  }

  const conversation = await dentalRepository.getConversation(
    context.clinicId,
    context.conversationId,
  );
  if (conversation && conversation.status !== "agent_active") {
    return deny(
      context,
      "create_appointment",
      "conversation_owned",
      `Диалогом занимается человек (${conversation.status})`,
    );
  }

  if (!hasExplicitConfirmation(context.latestMessage)) {
    return {
      ok: false,
      code: "confirmation_required",
      reason: "Нет явного подтверждения в последнем сообщении пациента",
    };
  }

  const state = rateState(context.conversationId);
  state.bookings = prune(state.bookings, 24 * 60 * 60 * 1000);
  if (state.bookings.some((value) => value > Date.now() - BOOKING_COOLDOWN_MS)) {
    return deny(context, "create_appointment", "rate_limited", "Повторная запись слишком быстро");
  }
  if (state.bookings.length >= BOOKING_DAILY_LIMIT) {
    return deny(
      context,
      "create_appointment",
      "rate_limited",
      "Достигнут суточный лимит записей в одном диалоге",
    );
  }
  state.bookings.push(Date.now());
  return { ok: true };
}

/** Handoff is always allowed: stopping automation is never the dangerous path. */
export function authorizeHandoff(): Authorization {
  return { ok: true };
}

/**
 * Defence in depth: the tool schemas do not accept identity fields, but if a
 * future schema ever does, the model must still not be able to choose whose
 * data it touches.
 */
export function rejectIdentityArguments(args: Record<string, unknown>): Authorization {
  const forbidden = ["clinicid", "patientphone", "patientname", "patientid", "userid", "role"];
  const offender = Object.keys(args).find((key) => forbidden.includes(key.toLowerCase()));
  if (!offender) return { ok: true };
  return {
    ok: false,
    code: "identity_from_model",
    reason: `Инструмент не принимает поле «${offender}»: личность берётся из сессии`,
  };
}

export function resetRateLimits(): void {
  globalThis.dentalFlowRateLimits = new Map();
}
