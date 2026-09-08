import { dentalRepository } from "@/lib/data/repository";
import { sendWhatsAppTemplate } from "@/lib/whatsapp/meta";
import {
  listActiveChannels,
  primaryChannel,
  type WhatsAppChannel,
} from "@/lib/whatsapp/channels";

export async function findDueAppointmentReminders(clinicId: string, now = new Date()) {
  const settings = await dentalRepository.getAgentSettings(clinicId);
  if (!settings.remindersEnabled) return [];
  const latestStart = now.getTime() + settings.reminderLeadHours * 60 * 60_000;
  return (await dentalRepository.listAppointments(clinicId))
    .filter(
      (item) =>
        item.status === "confirmed" &&
        !item.reminderSentAt &&
        new Date(item.startsAt).getTime() > now.getTime() &&
        new Date(item.startsAt).getTime() <= latestStart,
    );
}

/**
 * Рассылка напоминаний одной клиники.
 *
 * Номер и шаблон берутся из её канала, а не из окружения: с общим
 * WHATSAPP_PHONE_NUMBER_ID пациенты всех клиник получали бы напоминание с
 * одного номера и от чужого имени. Клиника без активного канала пропускается —
 * слать ей нечем.
 */
export async function sendDueAppointmentReminders(
  clinicId: string,
  now = new Date(),
  channel?: WhatsAppChannel,
) {
  const active = channel ?? (await primaryChannel(clinicId));
  if (!active) return [];

  const clinic = await dentalRepository.getClinic(clinicId);
  const due = await findDueAppointmentReminders(clinicId, now);
  const results = [];

  for (const appointment of due) {
    const startsAt = new Date(appointment.startsAt);
    const dateTime = new Intl.DateTimeFormat("ru-RU", {
      timeZone: clinic.timezone,
      day: "numeric",
      month: "long",
      hour: "2-digit",
      minute: "2-digit",
    }).format(startsAt);
    const delivery = await sendWhatsAppTemplate({
      to: appointment.patientPhone,
      phoneNumberId: active.phoneNumberId,
      templateName: active.reminderTemplate,
      languageCode: active.reminderLanguage,
      bodyParameters: [appointment.patientName, clinic.name, dateTime],
      accessToken: active.accessToken ?? undefined,
    });
    if (delivery.sent) {
      await dentalRepository.markReminderSent(clinicId, appointment.id, now.toISOString());
    }
    results.push({ appointmentId: appointment.id, ...delivery });
  }
  return results;
}

/**
 * Обход всех клиник, у которых есть активный номер.
 *
 * Cron один на приложение, а клиник много: без этого прохода напоминания
 * получали бы только пациенты той клиники, чей id стоял в маршруте константой.
 * Ошибка в одной клинике не должна отменять рассылку остальным — поэтому
 * каждая обрабатывается отдельно, а её отказ попадает в результат.
 */
export async function sendDueRemindersForAllClinics(now = new Date()) {
  const channels = await listActiveChannels();
  const results = [];

  for (const channel of channels) {
    try {
      const sent = await sendDueAppointmentReminders(channel.clinicId, now, channel);
      results.push({ clinicId: channel.clinicId, sent });
    } catch (error) {
      console.error("[reminders] клиника пропущена из-за ошибки", {
        clinicId: channel.clinicId,
        message: error instanceof Error ? error.message : String(error),
      });
      results.push({
        clinicId: channel.clinicId,
        sent: [],
        error: error instanceof Error ? error.message : "неизвестная ошибка",
      });
    }
  }
  return results;
}
