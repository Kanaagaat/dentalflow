import { handleCallback } from "@vercel/queue";
import { processReminderWakeup, reminderRetry } from "@/lib/reminders/queue";

export const runtime = "nodejs";

/**
 * Потребитель будильников напоминаний (`lib/reminders/queue.ts`).
 *
 * Публичного адреса у него нет: вызвать функцию может только инфраструктура
 * Vercel Queues по триггеру из `vercel.json`. Будильник подтверждается, когда
 * обработчик завершился, и повторяется, когда он бросил ошибку — в том числе
 * когда замок рассылки держит другой проход.
 */
export const POST = handleCallback(
  (message: unknown, metadata) => processReminderWakeup(message, metadata),
  { retry: reminderRetry },
);
