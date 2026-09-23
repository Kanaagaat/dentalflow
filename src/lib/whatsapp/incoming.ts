/**
 * Обработка одного входящего сообщения пациента: ответ агента, отправка в
 * WhatsApp и запись результата доставки рядом с ответом.
 *
 * Живёт отдельно от вебхука, потому что вызывается из двух мест: из
 * потребителя очереди (`/api/queues/whatsapp-incoming`) и из самого вебхука,
 * когда очередь недоступна — локально, в тестах или при сбое публикации.
 */

import { processPatientMessage } from "@/lib/agent/process-message";
import { dentalRepository } from "@/lib/data/repository";
import type { AgentSettings } from "@/lib/domain-types";
import { resolveChannel, sendingToken, type WhatsAppChannel } from "@/lib/whatsapp/channels";
import { recordDeliveryResult, recordDraft } from "@/lib/whatsapp/delivery";
import {
  getWhatsAppRuntimeStatus,
  isRetryableWhatsAppFailure,
  sendWhatsAppText,
  shouldDeliverWhatsAppReply,
  type IncomingWhatsAppMessage,
} from "@/lib/whatsapp/meta";
import { runWhatsAppSingleFlight } from "@/lib/whatsapp/single-flight";

/**
 * Задание на обработку. Токен канала сюда не кладётся: задание хранится в
 * очереди, а токен потребитель берёт из реестра каналов сам.
 */
export interface IncomingJob {
  clinicId: string;
  message: IncomingWhatsAppMessage;
}

export interface IncomingResult {
  /** Meta временно не приняла ответ — задание стоит повторить. */
  retryableFailure: boolean;
  /** Режим агента, с которым обработано сообщение; null — не обрабатывалось. */
  mode: AgentSettings["mode"] | null;
}

export interface IncomingOptions {
  /** Канал уже найден вызывающим — повторный запрос к реестру не нужен. */
  channel?: WhatsAppChannel;
  /**
   * Последняя попытка: повторов больше не будет, поэтому временный отказ Meta
   * обрабатывается как окончательный — диалог уходит человеку.
   */
  finalAttempt?: boolean;
}

export async function handleIncomingMessage(
  job: IncomingJob,
  options: IncomingOptions = {},
): Promise<IncomingResult> {
  const { message } = job;
  const channel = options.channel ?? (await resolveChannel(message.phoneNumberId));
  // Между публикацией и обработкой номер могли приостановить или передать
  // другой клинике. Отвечать от имени такого номера нельзя.
  if (!channel || channel.status !== "active" || channel.clinicId !== job.clinicId) {
    console.warn("[whatsapp-incoming] номер больше не обслуживается — сообщение пропущено", {
      clinicId: job.clinicId,
      phoneNumberId: message.phoneNumberId,
    });
    return { retryableFailure: false, mode: null };
  }

  const clinicId = channel.clinicId;
  const settings = await dentalRepository.getAgentSettings(clinicId);
  const runtimeStatus = getWhatsAppRuntimeStatus(settings.mode);

  const flight = await runWhatsAppSingleFlight(`${clinicId}:${message.externalId}`, async () => {
    const reply = await processPatientMessage({
      clinicId,
      conversationId: `wa_${message.from}`,
      patientName: message.patientName,
      patientPhone: message.from,
      message: message.body,
      externalId: message.externalId,
      attachment: message.attachment,
      runtimeMode: runtimeStatus.mode,
    });
    const alreadyDelivered = await dentalRepository.hasDeliveredExternalReply(
      clinicId,
      message.externalId,
    );
    const shouldSend =
      !reply.silent && shouldDeliverWhatsAppReply(runtimeStatus.mode, alreadyDelivered);
    const delivery = shouldSend
      ? await sendWhatsAppText(message.from, reply.text, channel.phoneNumberId, sendingToken(channel))
      : {
          sent: false as const,
          reason: alreadyDelivered ? "Reply already delivered" : `Agent mode: ${runtimeStatus.mode}`,
        };
    if (delivery.sent) {
      await dentalRepository.markExternalReplyDelivered(clinicId, message.externalId);
    }
    const retryableFailure =
      shouldSend && !delivery.sent && isRetryableWhatsAppFailure(delivery);

    // Результат отправки пишется рядом с ответом агента: в админке видно
    // «не доставлено» и причину, а не молчащий номер.
    const conversationId = `wa_${message.from}`;
    const replyMessage = await dentalRepository.findReplyMessage(clinicId, message.externalId);
    if (replyMessage) {
      if (shouldSend || alreadyDelivered) {
        const outcome = await recordDeliveryResult({
          clinicId,
          conversationId,
          messageId: replyMessage.id,
          delivery: alreadyDelivered ? { sent: true } : delivery,
          phoneNumberId: channel.phoneNumberId,
          categoryHint: "service",
        });
        // Постоянный отказ — это потерянное обращение: диалог уходит
        // человеку. Временный отказ повторит очередь (или Meta), кроме
        // последней попытки — после неё повторять уже некому.
        if (outcome.status === "failed" && (!retryableFailure || options.finalAttempt)) {
          await dentalRepository.markHandoff(
            clinicId,
            conversationId,
            `Ответ не доставлен: ${outcome.error ?? "причина неизвестна"}`,
          );
        }
      } else {
        await recordDraft({
          clinicId,
          conversationId,
          messageId: replyMessage.id,
          mode: runtimeStatus.mode,
        });
      }
    }

    if (shouldSend && !delivery.sent) {
      console.error("[whatsapp-incoming] reply was not delivered", {
        clinicId,
        mode: runtimeStatus.mode,
        reason: delivery.reason,
        metaCode: "metaCode" in delivery ? delivery.metaCode : null,
        metaSubcode: "metaSubcode" in delivery ? delivery.metaSubcode : null,
      });
    }
    return { retryableFailure: retryableFailure && !options.finalAttempt };
  });

  return { retryableFailure: flight.value.retryableFailure, mode: runtimeStatus.mode };
}
