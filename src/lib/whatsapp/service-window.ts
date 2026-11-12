import type { Conversation } from "@/lib/domain-types";

/** Окно обслуживания WhatsApp: 24 часа с последнего сообщения пациента. */
export const SERVICE_WINDOW_MS = 24 * 60 * 60_000;

/**
 * Писал ли пациент за последние сутки.
 *
 * WhatsApp делит исходящие на два вида: шаблон можно слать когда угодно, а
 * свободный текст — только 24 часа после сообщения пациента. Вне окна Meta
 * отклоняет обычное сообщение, поэтому проверять окно нужно до отправки, а не
 * узнавать о нём из отказа.
 */
export function isServiceWindowOpen(
  conversation: Pick<Conversation, "messages">,
  now = new Date(),
): boolean {
  let lastInbound = 0;
  for (const message of conversation.messages) {
    if (message.role !== "patient") continue;
    const at = new Date(message.createdAt).getTime();
    if (at > lastInbound) lastInbound = at;
  }
  return lastInbound > 0 && now.getTime() - lastInbound < SERVICE_WINDOW_MS;
}
