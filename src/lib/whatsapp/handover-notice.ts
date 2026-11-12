/**
 * Сообщение пациенту о том, кто дальше ведёт диалог.
 *
 * Кнопки «Взять» и «Вернуть агенту» раньше меняли только статус в админке.
 * Пациент не знал, что дальше ему пишет человек, а после возврата — что на
 * следующий вопрос снова ответит ассистент. Теперь переключение по кнопке
 * сопровождается коротким шаблонным сообщением.
 *
 * Сообщение не уходит:
 * - когда администратор сам пишет пациенту — из админки или из приложения
 *   WhatsApp Business. Его сообщение и есть переход, второе было бы лишним
 *   платным сообщением;
 * - при суточном возврате всех диалогов агенту: он идёт ночью и разом по всем
 *   клиникам, разговор к этому времени давно закончен;
 * - когда агент не отвечает сам (черновики, пауза): пациенту и так пишет
 *   только человек, для него ничего не переключается;
 * - когда окно обслуживания WhatsApp закрыто: свободный текст Meta не примет;
 * - на замаскированный номер демо-диалога.
 */

import { afterResponse } from "@/lib/after-response";
import { handoverNoticeText, type HandoverTarget } from "@/lib/agent/handover";
import { isDialablePhone } from "@/lib/data/phone";
import { dentalRepository } from "@/lib/data/repository";
import type { Conversation, Message } from "@/lib/domain-types";
import { deliverMessage } from "@/lib/whatsapp/delivery";
import { getEffectiveWhatsAppMode } from "@/lib/whatsapp/meta";
import { isServiceWindowOpen } from "@/lib/whatsapp/service-window";

export type HandoverNoticeSkip =
  | "agent_not_automatic"
  | "no_dialable_phone"
  | "service_window_closed";

export type HandoverNoticeResult =
  | { status: "skipped"; reason: HandoverNoticeSkip }
  | { status: "recorded"; message: Message };

interface HandoverNoticeInput {
  clinicId: string;
  /** Диалог до переключения: из него берутся номер и последнее сообщение пациента. */
  conversation: Conversation;
  target: HandoverTarget;
  now?: Date;
}

/**
 * Кладёт сообщение о переходе в переписку и отправляет его пациенту.
 *
 * Сообщение записывается сразу — администратор видит его в ответе кнопки, —
 * а отправка в Meta и запись статуса доставки идут после ответа: с ними кнопка
 * отвечала бы секунды. Неудачная отправка видна в переписке так же, как у
 * обычного ответа, а переключение статуса она не отменяет. Сбой здесь тоже не
 * ломает переключение: статус уже сменился, и администратор должен увидеть
 * диалог взятым (или возвращённым), а не ошибку.
 */
export async function notifyHandover(
  input: HandoverNoticeInput,
): Promise<HandoverNoticeResult | null> {
  const { clinicId, conversation, target } = input;
  try {
    const settings = await dentalRepository.getAgentSettings(clinicId);
    if (getEffectiveWhatsAppMode(settings.mode) !== "automatic") {
      return { status: "skipped", reason: "agent_not_automatic" };
    }
    if (!isDialablePhone(conversation.phoneMasked)) {
      return { status: "skipped", reason: "no_dialable_phone" };
    }
    if (!isServiceWindowOpen(conversation, input.now)) {
      return { status: "skipped", reason: "service_window_closed" };
    }

    const body = handoverNoticeText(target, settings.language, conversation);
    const message = await dentalRepository.addMessage(clinicId, conversation.id, {
      role: "staff",
      body,
    });
    await afterResponse(() => sendNotice(input, message));
    return { status: "recorded", message };
  } catch (error) {
    logFailure(input, error);
    return null;
  }
}

async function sendNotice(input: HandoverNoticeInput, message: Message): Promise<void> {
  try {
    const delivery = await deliverMessage({
      clinicId: input.clinicId,
      conversationId: input.conversation.id,
      messageId: message.id,
      to: input.conversation.phoneMasked,
      body: message.body,
    });
    if (delivery.status === "failed") {
      console.warn("[handover-notice] сообщение о переходе не доставлено", {
        clinicId: input.clinicId,
        conversationId: input.conversation.id,
        target: input.target,
        error: delivery.error,
      });
    }
  } catch (error) {
    logFailure(input, error);
  }
}

function logFailure(input: HandoverNoticeInput, error: unknown) {
  console.error("[handover-notice] не удалось отправить сообщение о переходе", {
    clinicId: input.clinicId,
    conversationId: input.conversation.id,
    target: input.target,
    message: error instanceof Error ? error.message : String(error),
  });
}

/** Диалог после переключения вместе с только что записанным сообщением. */
export function withHandoverNotice(
  conversation: Conversation,
  notice: HandoverNoticeResult | null,
): Conversation {
  if (notice?.status !== "recorded") return conversation;
  if (conversation.messages.some((item) => item.id === notice.message.id)) return conversation;
  return {
    ...conversation,
    lastMessageAt: notice.message.createdAt,
    messages: [...conversation.messages, notice.message],
  };
}
