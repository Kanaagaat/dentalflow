import { handleCallback } from "@vercel/queue";
import { incomingRetry, processQueuedIncoming } from "@/lib/whatsapp/incoming-queue";

export const runtime = "nodejs";

/**
 * Потребитель очереди входящих сообщений WhatsApp.
 *
 * Публичного адреса у него нет: вызвать функцию может только инфраструктура
 * Vercel Queues по триггеру из `vercel.json`. Сообщение подтверждается, когда
 * обработчик завершился, и повторяется, когда он бросил ошибку.
 */
export const POST = handleCallback(processQueuedIncoming, { retry: incomingRetry });
