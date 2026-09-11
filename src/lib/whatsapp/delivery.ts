/**
 * Одно место, где исходящее сообщение уходит в WhatsApp и где записывается,
 * что из этого вышло.
 *
 * До этого результат отправки нигде не хранился: при истёкшем токене агент
 * «отвечал» в базу, пациент видел молчание, а владелец — обычный диалог без
 * единого признака проблемы. Теперь причина лежит рядом с сообщением.
 */

import { isDialablePhone } from "@/lib/data/phone";
import { dentalRepository } from "@/lib/data/repository";
import type { AgentSettings, MessageDeliveryStatus } from "@/lib/domain-types";
import { sendWhatsAppText } from "@/lib/whatsapp/meta";

export interface DeliveryOutcome {
  status: MessageDeliveryStatus;
  /** Причина по-русски, если сообщение не ушло. */
  error: string | null;
}

/** Почему ответ не отправляется в режиме черновиков или на паузе. */
export function draftReason(mode: AgentSettings["mode"]): string {
  if (mode === "paused") {
    return "Агент на паузе: ответ сохранён в диалоге, но пациенту не отправлен. Снимите паузу в настройках или отправьте ответ вручную.";
  }
  return "Режим «Черновики»: ответ сохранён в диалоге, но пациенту не отправлен. Включите автоответы в настройках или отправьте ответ кнопкой «Отправить».";
}

/** Помечает ответ как неотправленный черновик — это тоже результат. */
export function recordDraft(input: {
  clinicId: string;
  conversationId: string;
  messageId: string;
  mode: AgentSettings["mode"];
}): DeliveryOutcome {
  const outcome: DeliveryOutcome = { status: "draft", error: draftReason(input.mode) };
  dentalRepository.setMessageDelivery(
    input.clinicId,
    input.conversationId,
    input.messageId,
    outcome,
  );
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
  const existing = dentalRepository.getMessage(
    input.clinicId,
    input.conversationId,
    input.messageId,
  );
  // Meta повторяет доставку webhook при любой заминке. Второй раз то же
  // сообщение пациенту не уходит.
  if (existing?.deliveryStatus === "sent") {
    return { status: "sent", error: null };
  }

  if (!isDialablePhone(input.to)) {
    const outcome: DeliveryOutcome = {
      status: "failed",
      error: `Телефон пациента не годится для отправки: ${input.to}. У демо-диалогов номер замаскирован.`,
    };
    dentalRepository.setMessageDelivery(
      input.clinicId,
      input.conversationId,
      input.messageId,
      outcome,
    );
    return outcome;
  }

  const result = await sendWhatsAppText(
    input.to,
    input.body,
    input.phoneNumberId ?? process.env.WHATSAPP_PHONE_NUMBER_ID ?? "",
  );
  const outcome: DeliveryOutcome = result.sent
    ? { status: "sent", error: null }
    : { status: "failed", error: result.reason };

  dentalRepository.setMessageDelivery(input.clinicId, input.conversationId, input.messageId, {
    ...outcome,
    externalId: result.sent ? result.messageId : null,
  });
  return outcome;
}
