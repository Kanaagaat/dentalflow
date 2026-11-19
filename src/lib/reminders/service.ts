import { dentalRepository } from "@/lib/data/repository";
import { phoneKey } from "@/lib/data/phone";
import { loadReminderHolds, reminderOnHold } from "@/lib/booking/absences";
import { hasDatabase, transaction } from "@/lib/db/client";
import {
  sendWhatsAppTemplate,
  sendWhatsAppText,
  type WhatsAppDeliveryResult,
} from "@/lib/whatsapp/meta";
import {
  listActiveChannels,
  primaryChannel,
  sendingToken,
  type WhatsAppChannel,
} from "@/lib/whatsapp/channels";
import { registerOutboundWhatsApp } from "@/lib/usage/repository";
import { isServiceWindowOpen } from "@/lib/whatsapp/service-window";
import type { Appointment, Message } from "@/lib/domain-types";

/**
 * Запись через WhatsApp, сделанная меньше чем за столько часов до приёма,
 * напоминания не получает: подтверждение с временем только что пришло в тот же
 * чат. Напоминание — платный шаблон (~8 ₸), и слать его через час после
 * «Запись подтверждена!» — лишний расход и лишний шум для пациента.
 */
const FRESH_BOOKING_HOURS = 12;

export function recentlyConfirmedInChat(item: Appointment): boolean {
  if (item.source !== "whatsapp" || item.rescheduledAt) return false;
  const bookedAt = Date.parse(item.createdAt);
  return (
    Number.isFinite(bookedAt) &&
    Date.parse(item.startsAt) - bookedAt < FRESH_BOOKING_HOURS * 60 * 60_000
  );
}

export async function findDueAppointmentReminders(clinicId: string, now = new Date()) {
  const settings = await dentalRepository.getAgentSettings(clinicId);
  if (!settings.remindersEnabled) return [];
  const latestStart = now.getTime() + settings.reminderLeadHours * 60 * 60_000;
  // Врач отсутствует — напоминание на старое время не уходит, пока
  // администратор не перенёс, не отменил запись или не снял отсутствие.
  const holds = await loadReminderHolds(clinicId);
  return (await dentalRepository.listAppointments(clinicId))
    .filter(
      (item) =>
        item.status === "confirmed" &&
        !item.reminderSentAt &&
        !recentlyConfirmedInChat(item) &&
        !reminderOnHold(item, holds.absences, holds.timeZone) &&
        new Date(item.startsAt).getTime() > now.getTime() &&
        new Date(item.startsAt).getTime() <= latestStart,
    );
}


/** Текст напоминания. Совпадает с телом шаблона appointment_reminder_ru. */
function reminderText(patientName: string, clinicName: string, dateTime: string): string {
  return (
    `Здравствуйте, ${patientName}! Напоминаем о вашей записи в клинику ` +
    `«${clinicName}»: ${dateTime}. Если планы изменились, ответьте на это ` +
    "сообщение — перенесём или отменим."
  );
}

/** Диалог пациента по его номеру: `wa_<цифры>`. */
function conversationIdFor(phone: string): string | null {
  const digits = phoneKey(phone);
  return digits ? `wa_${digits}` : null;
}

/**
 * Кладёт отправленное напоминание в переписку.
 *
 * Две причины. Первая: владелец открывает диалог и видит, что клиника писала
 * пациенту, — раньше напоминание существовало только в логах. Вторая важнее:
 * Meta возвращает исходящие сообщения эхом, и сообщение, которого нет в
 * переписке, вебхук примет за ответ живого сотрудника и выключит агента в этом
 * диалоге.
 */
async function recordSentReminder(
  clinicId: string,
  patientName: string,
  patientPhone: string,
  body: string,
): Promise<Message | null> {
  const conversationId = conversationIdFor(patientPhone);
  if (!conversationId) return null;
  await dentalRepository.ensureConversation(
    clinicId,
    conversationId,
    patientName,
    phoneKey(patientPhone),
  );
  return dentalRepository.addMessage(clinicId, conversationId, {
    role: "agent",
    body,
    kind: "reminder",
    deliveryStatus: "sent",
  });
}

/**
 * Писал ли пациент за последние сутки.
 *
 * WhatsApp делит исходящие на два вида: шаблон можно слать когда угодно, а
 * свободный текст — только 24 часа после сообщения пациента. Диалог заводится
 * по номеру (`wa_<цифры>`), поэтому запись, сделанную через агента, легко
 * связать с перепиской.
 */
async function serviceWindowOpen(
  clinicId: string,
  phone: string,
  now: Date,
): Promise<boolean> {
  const conversationId = conversationIdFor(phone);
  if (!conversationId) return false;
  const conversation = await dentalRepository.getConversation(clinicId, conversationId);
  return conversation ? isServiceWindowOpen(conversation, now) : false;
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
    let delivery: WhatsAppDeliveryResult = await sendWhatsAppTemplate({
      to: appointment.patientPhone,
      phoneNumberId: active.phoneNumberId,
      templateName: active.reminderTemplate,
      languageCode: active.reminderLanguage,
      bodyParameters: [appointment.patientName, clinic.name, dateTime],
      accessToken: sendingToken(active),
    });
    let categoryHint: "utility" | "service" = "utility";

    // Шаблон — единственный способ написать первым, но он же единственная
    // точка отказа: пока Meta его не одобрила, переименовала или приостановила,
    // не уходит ни одно напоминание. Если пациент писал за последние сутки,
    // окно обслуживания открыто и тот же текст доходит обычным сообщением.
    // Причина отказа шаблона при этом не теряется — её показывает
    // /api/whatsapp/health, поэтому запасной путь не маскирует настройку.
    if (!delivery.sent && (await serviceWindowOpen(clinicId, appointment.patientPhone, now))) {
      console.warn("[reminders] шаблон отклонён, пробуем окно обслуживания", {
        appointmentId: appointment.id,
        reason: delivery.reason,
      });
      const inWindow = await sendWhatsAppText(
        appointment.patientPhone.replace(/\D/g, ""),
        reminderText(appointment.patientName, clinic.name, dateTime),
        active.phoneNumberId,
        sendingToken(active),
      );
      if (inWindow.sent) {
        delivery = inWindow;
        categoryHint = "service";
      }
    }

    if (delivery.sent) {
      await dentalRepository.markReminderSent(clinicId, appointment.id, now.toISOString());
      const message = await recordSentReminder(
        clinicId,
        appointment.patientName,
        appointment.patientPhone,
        reminderText(appointment.patientName, clinic.name, dateTime),
      );
      if (delivery.wamid) {
        await registerOutboundWhatsApp({
          clinicId,
          wamid: delivery.wamid,
          phoneNumberId: active.phoneNumberId,
          localMessageId: message?.id ?? null,
          conversationId: message?.conversationId ?? null,
          categoryHint,
          sentAt: now.toISOString(),
        });
      }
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
export const SWEEP_LOCK_KEY = 725_140_311;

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
  const clinics = await underSweepLock(() => sendDueRemindersForAllClinics(now));
  return clinics === null ? { ran: false, clinics: [] } : { ran: true, clinics };
}

/**
 * Проход одной клиники — его запускает будильник из очереди
 * (`lib/reminders/queue.ts`). Замок тот же, что у общего прохода: иначе
 * будильник и тик планировщика в одну минуту отправили бы пациенту два
 * напоминания. `ran: false` — замок занят, будильник повторит попытку.
 */
export async function runClinicReminderSweep(
  clinicId: string,
  now = new Date(),
): Promise<{ ran: boolean; sent: Awaited<ReturnType<typeof sendDueAppointmentReminders>> }> {
  const sent = await underSweepLock(() => sendDueAppointmentReminders(clinicId, now));
  return sent === null ? { ran: false, sent: [] } : { ran: true, sent };
}

/** `null` — замок держит другой проход. */
async function underSweepLock<T>(run: () => Promise<T>): Promise<T | null> {
  if (!hasDatabase()) return run();

  return transaction(async (client) => {
    const lock = await client.query<{ locked: boolean }>(
      "select pg_try_advisory_xact_lock($1) as locked",
      [SWEEP_LOCK_KEY],
    );
    if (!lock.rows[0]?.locked) return null;
    return run();
  });
}
