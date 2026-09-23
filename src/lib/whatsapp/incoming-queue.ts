/**
 * Очередь входящих сообщений WhatsApp (Vercel Queues).
 *
 * Раньше вебхук отвечал Meta только после того, как агент подумал (до 20
 * секунд на модель, ещё до 4 на проверку безопасности) и отправил ответ. Пока
 * он думал, Meta могла повторить событие, а сбой посреди обработки терял
 * сообщение целиком. Теперь вебхук кладёт сообщение в очередь и сразу отвечает
 * 200, а агент работает в потребителе `/api/queues/whatsapp-incoming`:
 * очередь хранит сообщение в трёх зонах доступности и повторяет обработку при
 * сбое, в том числе когда временно не отвечает Meta.
 *
 * Доставка «хотя бы один раз»: потребитель может получить одно сообщение
 * дважды. Это безопасно — `processPatientMessage` узнаёт уже обработанное
 * сообщение по идентификатору Meta, а уже доставленный ответ второй раз не
 * отправляется.
 *
 * Очередь работает только на Vercel. Локально, в тестах и при сбое публикации
 * вебхук обрабатывает сообщение сам, как раньше, — сообщение не теряется.
 */

import { send, type MessageMetadata, type RetryDirective } from "@vercel/queue";
import { z } from "zod";
import { dentalRepository } from "@/lib/data/repository";
import { handleIncomingMessage, type IncomingJob } from "@/lib/whatsapp/incoming";

export const INCOMING_TOPIC = "whatsapp-incoming";

/**
 * Сколько раз очередь пытается обработать сообщение. Совпадает с
 * `maxDeliveries` триггера в `vercel.json` — это проверяет тест.
 */
export const INCOMING_MAX_DELIVERIES = 6;

/** Паузы между попытками: ~9 минут в сумме, окно ответа WhatsApp — 24 часа. */
const RETRY_DELAYS_SECONDS = [10, 30, 60, 120, 300];

type Sender = (
  topic: string,
  payload: IncomingJob,
  options: { idempotencyKey: string; retentionSeconds: number },
) => Promise<unknown>;

let testSender: Sender | null = null;

/** Только для тестов: подменяет публикацию; `null` возвращает настоящую. */
export function setIncomingQueueSender(sender: Sender | null): void {
  testSender = sender;
}

/**
 * Очередь включена на Vercel. `WHATSAPP_QUEUE=off` — аварийный выключатель:
 * вебхук снова обрабатывает сообщения сам, без новой выкладки кода.
 */
export function incomingQueueEnabled(): boolean {
  if (process.env.WHATSAPP_QUEUE?.trim().toLowerCase() === "off") return false;
  return testSender !== null || process.env.VERCEL === "1";
}

/**
 * Кладёт сообщение в очередь. `false` — очередь выключена или публикация не
 * удалась, и сообщение нужно обработать сразу.
 */
export async function enqueueIncomingMessage(job: IncomingJob): Promise<boolean> {
  if (!incomingQueueEnabled()) return false;
  try {
    await (testSender ?? send)(INCOMING_TOPIC, job, {
      // Meta повторяет вебхук при любой заминке — очередь отбросит дубль сама.
      idempotencyKey: `${job.clinicId}:${job.message.externalId}`.slice(0, 256),
      retentionSeconds: 24 * 60 * 60,
    });
    return true;
  } catch (error) {
    console.error("[whatsapp-queue] публикация не удалась — обрабатываю сразу", {
      clinicId: job.clinicId,
      message: error instanceof Error ? error.message : String(error),
    });
    return false;
  }
}

const incomingJobSchema = z.object({
  clinicId: z.string().min(1),
  message: z.object({
    externalId: z.string().min(1),
    from: z.string().min(1),
    patientName: z.string(),
    body: z.string(),
    phoneNumberId: z.string().min(1),
    attachment: z
      .enum(["audio", "image", "video", "document", "location", "contacts"])
      .optional(),
  }),
});

/** Временный отказ Meta: сообщение нужно повторить позже. */
class RetryableDeliveryError extends Error {
  constructor() {
    super("WhatsApp временно не принял ответ");
  }
}

/** Потребитель очереди: одно сообщение пациента. */
export async function processQueuedIncoming(
  payload: unknown,
  metadata: Pick<MessageMetadata, "deliveryCount" | "messageId">,
): Promise<void> {
  const parsed = incomingJobSchema.safeParse(payload);
  if (!parsed.success) {
    // Повтор не исправит испорченное задание — подтверждаем и пишем в лог.
    console.error("[whatsapp-queue] задание не разобрано, пропускаю", {
      messageId: metadata.messageId,
    });
    return;
  }
  const job = parsed.data;
  const finalAttempt = metadata.deliveryCount >= INCOMING_MAX_DELIVERIES;
  try {
    const result = await handleIncomingMessage(job, { finalAttempt });
    if (result.retryableFailure) throw new RetryableDeliveryError();
  } catch (error) {
    if (!finalAttempt) throw error;
    // Попытки кончились. Молча потерять обращение хуже всего: диалог уходит
    // администратору, если сообщение пациента успело сохраниться.
    console.error("[whatsapp-queue] сообщение не обработано после всех попыток", {
      clinicId: job.clinicId,
      messageId: metadata.messageId,
      message: error instanceof Error ? error.message : String(error),
    });
    await dentalRepository
      .markHandoff(
        job.clinicId,
        `wa_${job.message.from}`,
        "Сообщение пациента не обработано автоматически — ответьте вручную",
      )
      .catch(() => undefined);
  }
}

/** Политика повторов: нарастающие паузы, после последней попытки — стоп. */
export function incomingRetry(
  _error: unknown,
  metadata: Pick<MessageMetadata, "deliveryCount">,
): RetryDirective {
  if (metadata.deliveryCount >= INCOMING_MAX_DELIVERIES) return { acknowledge: true };
  return {
    afterSeconds:
      RETRY_DELAYS_SECONDS[metadata.deliveryCount - 1] ?? RETRY_DELAYS_SECONDS.at(-1) ?? 300,
  };
}
