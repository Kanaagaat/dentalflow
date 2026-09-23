/**
 * Одно место, где записывается, что стало с исходящим сообщением.
 *
 * До этого результат отправки жил только в `console.error`: при истёкшем токене
 * агент «отвечал» в базу, пациент видел молчание, а у владельца в админке был
 * обычный диалог без единого признака проблемы. Теперь причина лежит рядом с
 * сообщением и видна в переписке.
 */

import { getConfiguredAgentMode } from "@/lib/agent/agent-mode";
import { isDialablePhone } from "@/lib/data/phone";
import { dentalRepository } from "@/lib/data/repository";
import type { AgentSettings, MessageDeliveryStatus } from "@/lib/domain-types";
import { sendWhatsAppText, type WhatsAppDeliveryResult } from "@/lib/whatsapp/meta";
import { primaryChannel, sendingToken } from "@/lib/whatsapp/channels";
import { registerOutboundWhatsApp } from "@/lib/usage/repository";
import type { WhatsAppCategory } from "@/lib/usage/types";

export interface DeliveryOutcome {
  status: MessageDeliveryStatus;
  /** Причина по-русски, если сообщение не ушло. */
  error: string | null;
}

/** Почему ответ не отправляется в режиме черновиков или на паузе. */
export function draftReason(mode: AgentSettings["mode"]): string {
  const capped = getConfiguredAgentMode();
  const envNote =
    capped === "draft" || capped === "paused"
      ? ` Режим задан переменной окружения AGENT_DEFAULT_MODE=${capped}: она перебивает настройку из админки.`
      : "";

  if (mode === "paused") {
    return `Агент на паузе: ответ сохранён в диалоге, но пациенту не отправлен.${envNote || " Снимите паузу в настройках или отправьте ответ вручную."}`;
  }
  return `Режим «Черновики»: ответ сохранён в диалоге, но пациенту не отправлен.${envNote || " Включите автоответы в настройках или отправьте ответ кнопкой «Отправить»."}`;
}

/** Помечает ответ как неотправленный черновик — это тоже результат. */
export async function recordDraft(input: {
  clinicId: string;
  conversationId: string;
  messageId: string;
  mode: AgentSettings["mode"];
}): Promise<DeliveryOutcome> {
  const outcome: DeliveryOutcome = { status: "draft", error: draftReason(input.mode) };
  await dentalRepository.setMessageDelivery(
    input.clinicId,
    input.conversationId,
    input.messageId,
    outcome,
  );
  return outcome;
}

/** Русская причина отказа: подсказка по коду, а не текст ответа Meta. */
export function describeDeliveryFailure(
  delivery: Extract<WhatsAppDeliveryResult, { sent: false }>,
): string {
  const hint = delivery.hint ?? delivery.reason;
  return delivery.metaCode ? `${hint} Код Meta ${delivery.metaCode}.` : hint;
}

export async function recordDeliveryResult(input: {
  clinicId: string;
  conversationId: string;
  messageId: string;
  delivery: WhatsAppDeliveryResult;
  phoneNumberId?: string;
  categoryHint?: WhatsAppCategory;
}): Promise<DeliveryOutcome> {
  const outcome: DeliveryOutcome = input.delivery.sent
    ? { status: "sent", error: null }
    : { status: "failed", error: describeDeliveryFailure(input.delivery) };
  await dentalRepository.setMessageDelivery(
    input.clinicId,
    input.conversationId,
    input.messageId,
    outcome,
  );
  if (input.delivery.sent && input.delivery.wamid && input.phoneNumberId) {
    await registerOutboundWhatsApp({
      clinicId: input.clinicId,
      wamid: input.delivery.wamid,
      phoneNumberId: input.phoneNumberId,
      localMessageId: input.messageId,
      conversationId: input.conversationId,
      categoryHint: input.categoryHint ?? "service",
      sentAt: new Date().toISOString(),
    });
  }
  return outcome;
}

export async function deliverMessage(input: {
  clinicId: string;
  conversationId: string;
  messageId: string;
  to: string;
  body: string;
  phoneNumberId?: string;
}): Promise<DeliveryOutcome> {
  if (getConfiguredAgentMode() === "paused") {
    const outcome: DeliveryOutcome = {
      status: "failed",
      error: "Глобальная пауза AGENT_DEFAULT_MODE=paused запрещает исходящие сообщения.",
    };
    await dentalRepository.setMessageDelivery(
      input.clinicId,
      input.conversationId,
      input.messageId,
      outcome,
    );
    return outcome;
  }

  const existing = await dentalRepository.getMessage(
    input.clinicId,
    input.conversationId,
    input.messageId,
  );
  // Meta повторяет доставку webhook при любой заминке. Второй раз то же
  // сообщение пациенту не уходит.
  if (
    existing?.deliveryStatus === "sent" ||
    existing?.deliveryStatus === "delivered" ||
    existing?.deliveryStatus === "read"
  ) {
    return { status: existing.deliveryStatus, error: null };
  }

  if (!isDialablePhone(input.to)) {
    const outcome: DeliveryOutcome = {
      status: "failed",
      error: `Телефон пациента не годится для отправки: ${input.to}. У демо-диалогов номер замаскирован.`,
    };
    await dentalRepository.setMessageDelivery(
      input.clinicId,
      input.conversationId,
      input.messageId,
      outcome,
    );
    return outcome;
  }

  // Номер отправителя берётся из канала клиники, а не из окружения: с общим
  // WHATSAPP_PHONE_NUMBER_ID ответ администратора второй клиники ушёл бы
  // пациенту с номера первой.
  const channel = input.phoneNumberId ? null : await primaryChannel(input.clinicId);
  const phoneNumberId = input.phoneNumberId || channel?.phoneNumberId || "";
  if (!phoneNumberId) {
    const outcome: DeliveryOutcome = {
      status: "failed",
      error:
        "У клиники нет подключённого номера WhatsApp — отправить сообщение неоткуда. " +
        "Добавьте номер: npm run clinic:channel.",
    };
    await dentalRepository.setMessageDelivery(
      input.clinicId,
      input.conversationId,
      input.messageId,
      outcome,
    );
    return outcome;
  }

  const delivery = await sendWhatsAppText(
    input.to.replace(/\D/g, ""),
    input.body,
    phoneNumberId,
    channel ? sendingToken(channel) : undefined,
  );
  return await recordDeliveryResult({
    ...input,
    delivery,
    phoneNumberId,
    categoryHint: "service",
  });
}
