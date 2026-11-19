/**
 * Сообщение пациенту, когда администратор отменил его запись.
 *
 * Типичный случай — врач внезапно не вышел на работу: запись стоит, а принять
 * некому. Раньше администратор отменял её молча, и пациент узнавал об этом,
 * придя в клинику. Теперь вместе с отменой уходит короткое сообщение с
 * предложением перенести приём; ответ пациента подхватывает агент, который
 * умеет искать время и переносить запись.
 *
 * Сообщение не уходит:
 * - когда агент не отвечает сам (черновики, пауза) — тогда пациенту пишет
 *   человек, а автоматических сообщений от клиники быть не должно;
 * - когда у пациента нет диалога с клиникой или номер замаскирован;
 * - когда окно обслуживания WhatsApp закрыто: свободный текст Meta не примет.
 *   Администратор видит это в ответе и звонит сам;
 * - когда приём уже прошёл.
 */

import { afterResponse } from "@/lib/after-response";
import {
  isKazakhMessage,
  resolveTemplateLanguage,
  type ReplyLanguage,
} from "@/lib/agent/language";
import { dentalRepository } from "@/lib/data/repository";
import { isDialablePhone, phoneKey } from "@/lib/data/phone";
import type { Appointment, Conversation, Message } from "@/lib/domain-types";
import { deliverMessage } from "@/lib/whatsapp/delivery";
import { getEffectiveWhatsAppMode } from "@/lib/whatsapp/meta";
import { isServiceWindowOpen } from "@/lib/whatsapp/service-window";

export type CancellationNoticeSkip =
  | "agent_not_automatic"
  | "no_conversation"
  | "no_dialable_phone"
  | "service_window_closed"
  | "appointment_passed";

export type CancellationNoticeResult =
  | { status: "skipped"; reason: CancellationNoticeSkip }
  | { status: "recorded"; message: Message };

const LOCALES: Record<ReplyLanguage, string> = { ru: "ru-RU", kk: "kk-KZ", en: "en-GB" };

/** Текст сообщения. Время приёма — по часам клиники. */
export function cancellationNoticeText(
  language: ReplyLanguage,
  patientName: string,
  startsAt: string,
  timeZone: string,
): string {
  const when = new Intl.DateTimeFormat(LOCALES[language], {
    timeZone,
    day: "numeric",
    month: "long",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(new Date(startsAt));
  const name = patientName.trim();
  switch (language) {
    case "kk":
      return `Сәлеметсіз бе${name ? `, ${name}` : ""}! Өкінішке орай, ${when} қабылдауға жазылуыңыз бас тартылды. Басқа уақытқа ауыстырғыңыз келе ме? Өзіңізге ыңғайлы уақытты жазыңыз — таңдап береміз.`;
    case "en":
      return `Hello${name ? `, ${name}` : ""}! Unfortunately, your appointment on ${when} has been cancelled. Would you like to reschedule? Tell us what time suits you and we'll find a slot.`;
    default:
      return `Здравствуйте${name ? `, ${name}` : ""}! К сожалению, ваша запись на ${when} отменена. Хотите перенести? Напишите, когда вам удобно, — подберём время.`;
  }
}

/**
 * Записывает сообщение в переписку и отправляет его пациенту.
 *
 * Как и в `notifyHandover`, запись в переписку идёт сразу, а отправка в Meta —
 * после ответа, чтобы кнопка отмены не ждала WhatsApp. Сбой здесь не ломает
 * отмену: запись уже отменена.
 */
export async function notifyAppointmentCancelled(
  clinicId: string,
  appointment: Appointment,
  now = new Date(),
): Promise<CancellationNoticeResult | null> {
  try {
    if (Date.parse(appointment.startsAt) <= now.getTime()) {
      return { status: "skipped", reason: "appointment_passed" };
    }
    const settings = await dentalRepository.getAgentSettings(clinicId);
    if (getEffectiveWhatsAppMode(settings.mode) !== "automatic") {
      return { status: "skipped", reason: "agent_not_automatic" };
    }
    const key = phoneKey(appointment.patientPhone);
    const conversation = key
      ? await dentalRepository.getConversation(clinicId, `wa_${key}`)
      : undefined;
    if (!conversation) return { status: "skipped", reason: "no_conversation" };
    if (!isDialablePhone(conversation.phoneMasked)) {
      return { status: "skipped", reason: "no_dialable_phone" };
    }
    if (!isServiceWindowOpen(conversation, now)) {
      return { status: "skipped", reason: "service_window_closed" };
    }

    const clinic = await dentalRepository.getClinic(clinicId);
    const lastPatient = conversation.messages.findLast((item) => item.role === "patient");
    const language = resolveTemplateLanguage(
      settings.language,
      Boolean(lastPatient && isKazakhMessage(lastPatient.body)),
    );
    const body = cancellationNoticeText(
      language,
      appointment.patientName,
      appointment.startsAt,
      clinic.timezone,
    );
    const message = await dentalRepository.addMessage(clinicId, conversation.id, {
      role: "staff",
      body,
    });
    await afterResponse(() => send(clinicId, conversation, message));
    return { status: "recorded", message };
  } catch (error) {
    console.error("[cancellation-notice] не удалось уведомить пациента", {
      clinicId,
      appointmentId: appointment.id,
      message: error instanceof Error ? error.message : String(error),
    });
    return null;
  }
}

async function send(clinicId: string, conversation: Conversation, message: Message) {
  try {
    const delivery = await deliverMessage({
      clinicId,
      conversationId: conversation.id,
      messageId: message.id,
      to: conversation.phoneMasked,
      body: message.body,
    });
    if (delivery.status === "failed") {
      console.warn("[cancellation-notice] сообщение об отмене не доставлено", {
        clinicId,
        conversationId: conversation.id,
        error: delivery.error,
      });
    }
  } catch (error) {
    console.error("[cancellation-notice] сбой отправки", {
      clinicId,
      conversationId: conversation.id,
      message: error instanceof Error ? error.message : String(error),
    });
  }
}
