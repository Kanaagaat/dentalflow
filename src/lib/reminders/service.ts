import { dentalRepository } from "@/lib/data/repository";
import { hasDatabase, transaction } from "@/lib/db/client";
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

/**
 * Произвольное, но постоянное число: под ним проход держит advisory-lock.
 * Меняется только вместе с пониманием, что старые инстансы больше не работают.
 */
const SWEEP_LOCK_KEY = 725_140_311;

export type ClinicSweepResult = Awaited<ReturnType<typeof sendDueRemindersForAllClinics>>;

export interface ReminderSweep {
  /** Проход выполнен. `false` — тот же проход уже вёл другой запрос. */
  ran: boolean;
  clinics: ClinicSweepResult;
}

/**
 * Точка входа планировщика: один проход рассылки на всё приложение.
 *
 * Тик приходит снаружи (GitHub Actions, внешний пингер), и приходит он не по
 * линейке: задержавшийся запуск легко накладывается на следующий. Оба запроса
 * увидели бы одну и ту же запись неотправленной — `reminder_sent_at`
 * проставляется только после ответа WhatsApp, — и пациент получил бы два
 * одинаковых напоминания. Замок берётся попыткой, а не ожиданием: опоздавшему
 * тику нечего делать, работа уже идёт.
 *
 * Advisory-lock живёт в транзакции и снимается вместе с ней, поэтому упавший
 * проход не оставляет заблокированной рассылку. Без базы (память, тесты)
 * конкурентных инстансов нет, и проход идёт напрямую.
 */
export async function runReminderSweep(now = new Date()): Promise<ReminderSweep> {
  if (!hasDatabase()) {
    return { ran: true, clinics: await sendDueRemindersForAllClinics(now) };
  }

  return transaction(async (client) => {
    const lock = await client.query<{ locked: boolean }>(
      "select pg_try_advisory_xact_lock($1) as locked",
      [SWEEP_LOCK_KEY],
    );
    if (!lock.rows[0]?.locked) return { ran: false, clinics: [] };
    return { ran: true, clinics: await sendDueRemindersForAllClinics(now) };
  });
}
