/**
 * Будильники напоминаний о записи (Vercel Queues).
 *
 * Раньше рассылку запускал тик GitHub Actions «раз в 20 минут», а на деле
 * GitHub запускал его 3–4 раза в сутки: 22–23 сентября 2026 — в 07:22, 12:49,
 * 17:31 UTC и так далее. Напоминание за 1–2 часа до приёма почти всегда
 * попадало между запусками и не уходило.
 *
 * Теперь при создании, переносе и подтверждении записи в очередь кладётся
 * отложенное сообщение, которое приходит ровно в момент «за N часов до
 * приёма». Само оно ничего не отправляет: потребитель
 * `/api/queues/appointment-reminders` запускает обычный проход рассылки
 * клиники (`runClinicReminderSweep`) под тем же замком, что и тик
 * планировщика. Все правила — отменена ли запись, отправлено ли уже, свежая
 * ли запись из чата — остаются в одном месте, в `service.ts`.
 *
 * Будильник не хранит время записи: к моменту звонка запись могли перенести,
 * отменить, а упреждение в настройках — поменять. Потребитель перечитывает
 * всё из базы; если срок ещё не наступил, он ставит себя заново к новому
 * сроку.
 *
 * Сообщение очереди живёт не больше 7 дней вместе с задержкой, поэтому
 * будильник ставится только на записи ближайших 6 дней. Дальние подбирает
 * дозапись (`scheduleUpcomingReminders`), которую запускает каждый тик
 * `/api/reminders/run` — к тому времени, как запись войдёт в окно.
 *
 * Очередь работает только на Vercel. Локально и в тестах будильники не
 * ставятся, а рассылку по-прежнему запускает `/api/reminders/run`.
 */

import { send, type MessageMetadata, type RetryDirective } from "@vercel/queue";
import { z } from "zod";
import { dentalRepository } from "@/lib/data/repository";
import { listActiveChannels } from "@/lib/whatsapp/channels";
import { recentlyConfirmedInChat, runClinicReminderSweep } from "@/lib/reminders/service";
import { loadReminderHolds, reminderOnHold } from "@/lib/booking/absences";
import type { Appointment } from "@/lib/domain-types";

export const REMINDER_TOPIC = "appointment-reminders";

/**
 * Сколько раз очередь пытается обработать будильник. Совпадает с
 * `maxDeliveries` триггера в `vercel.json` — это проверяет тест.
 */
export const REMINDER_MAX_DELIVERIES = 8;

const HOUR_MS = 60 * 60_000;
const DAY_SECONDS = 24 * 60 * 60;

/** Задержка очереди вместе с хранением — не больше 7 дней; сутки — запас на повторы. */
export const REMINDER_HORIZON_MS = 6 * 24 * HOUR_MS;
const MAX_RETENTION_SECONDS = 7 * DAY_SECONDS;

/**
 * Будильник звонит чуть позже срока: проход считает запись «пора», когда до
 * приёма осталось не больше N часов, и звонок секунда в секунду мог бы
 * прийти на мгновение раньше.
 */
const WAKE_SLACK_SECONDS = 15;

/** Замок рассылки занят другим проходом — повторить скоро. */
const BUSY_RETRY_SECONDS = 20;
const RETRY_DELAYS_SECONDS = [30, 60, 120, 300, 600, 900, 1800];

export interface ReminderWakeup {
  clinicId: string;
  appointmentId: string;
}

type Sender = (
  topic: string,
  payload: ReminderWakeup,
  options: { delaySeconds: number; retentionSeconds: number; idempotencyKey: string },
) => Promise<unknown>;

let testSender: Sender | null = null;

/** Только для тестов: подменяет публикацию; `null` возвращает настоящую. */
export function setReminderQueueSender(sender: Sender | null): void {
  testSender = sender;
}

/**
 * Очередь включена на Vercel. `REMINDER_QUEUE=off` — аварийный выключатель:
 * будильники не ставятся, рассылку запускает только тик планировщика.
 */
export function reminderQueueEnabled(): boolean {
  if (process.env.REMINDER_QUEUE?.trim().toLowerCase() === "off") return false;
  return testSender !== null || process.env.VERCEL === "1";
}

/** Момент, с которого проход рассылки считает, что пора напомнить. */
export function reminderDueAt(startsAt: string, leadHours: number): number {
  return Date.parse(startsAt) - leadHours * HOUR_MS;
}

function awaitsReminder(appointment: Appointment, now: Date): boolean {
  return (
    appointment.status === "confirmed" &&
    !appointment.reminderSentAt &&
    Date.parse(appointment.startsAt) > now.getTime() &&
    !recentlyConfirmedInChat(appointment)
  );
}

/** Упреждение клиники в часах; `null` — напоминания выключены. */
async function leadHoursOf(clinicId: string): Promise<number | null> {
  const settings = await dentalRepository.getAgentSettings(clinicId);
  return settings.remindersEnabled ? settings.reminderLeadHours : null;
}

/**
 * Публикует будильник. `false` — ставить нечего: запись не ждёт напоминания
 * или срок дальше окна очереди. Ошибку публикации пробрасывает.
 */
async function enqueueWakeup(
  clinicId: string,
  appointment: Appointment,
  leadHours: number,
  now: Date,
  holds?: Awaited<ReturnType<typeof loadReminderHolds>>,
): Promise<boolean> {
  if (!awaitsReminder(appointment, now)) return false;
  // Врач отсутствует: будильник на старое время не ставим. Решение
  // администратора (перенос, отмена, снятие отсутствия) поставит новый.
  const { absences, timeZone } = holds ?? (await loadReminderHolds(clinicId));
  if (reminderOnHold(appointment, absences, timeZone)) return false;
  const dueAt = reminderDueAt(appointment.startsAt, leadHours);
  const delayMs = Math.max(0, dueAt - now.getTime());
  if (delayMs > REMINDER_HORIZON_MS) return false;

  const delaySeconds = Math.ceil(delayMs / 1000) + WAKE_SLACK_SECONDS;
  await (testSender ?? send)(
    REMINDER_TOPIC,
    { clinicId, appointmentId: appointment.id },
    {
      delaySeconds,
      retentionSeconds: Math.min(MAX_RETENTION_SECONDS, delaySeconds + DAY_SECONDS),
      // Один будильник на запись и срок: дозапись и повторная постановка того
      // же срока в пределах суток отбрасываются очередью. Перенос или новое
      // упреждение дают новый срок — и новый будильник.
      idempotencyKey: `${clinicId}:${appointment.id}:${new Date(dueAt).toISOString()}`.slice(0, 256),
    },
  );
  return true;
}

/**
 * Ставит будильник на запись. Вызывается после создания, переноса и
 * подтверждения записи.
 *
 * Запись от этого не зависит: при сбое очереди ошибка уходит в лог, а
 * напоминание подберёт дозапись следующего тика `/api/reminders/run`.
 */
export async function scheduleAppointmentReminder(
  clinicId: string,
  appointment: Appointment,
  now = new Date(),
): Promise<boolean> {
  if (!reminderQueueEnabled() || !awaitsReminder(appointment, now)) return false;
  try {
    const leadHours = await leadHoursOf(clinicId);
    if (leadHours === null) return false;
    return await enqueueWakeup(clinicId, appointment, leadHours, now);
  } catch (error) {
    console.error("[reminders-queue] будильник не поставлен", {
      clinicId,
      appointmentId: appointment.id,
      message: error instanceof Error ? error.message : String(error),
    });
    return false;
  }
}

/**
 * Дозапись будильников на все записи клиники в окне очереди.
 *
 * Страховка для записей, созданных мимо `scheduleAppointmentReminder`, и для
 * дальних записей, которые только что вошли в окно. Нужна и после смены
 * настроек: включили напоминания или поменяли упреждение — у записей новый
 * срок. Повтор безопасен: тот же будильник очередь отбрасывает по ключу, а
 * лишний звонок ничего не отправит — напоминание уже помечено.
 */
export async function scheduleUpcomingReminders(
  clinicId: string,
  now = new Date(),
): Promise<number> {
  if (!reminderQueueEnabled()) return 0;
  const leadHours = await leadHoursOf(clinicId);
  if (leadHours === null) return 0;

  let scheduled = 0;
  const holds = await loadReminderHolds(clinicId);
  for (const appointment of await dentalRepository.listAppointments(clinicId)) {
    if (await enqueueWakeup(clinicId, appointment, leadHours, now, holds)) scheduled += 1;
  }
  return scheduled;
}

/** Дозапись по всем клиникам с подключённым номером. Сбой одной не мешает другим. */
export async function scheduleUpcomingRemindersForAllClinics(
  now = new Date(),
): Promise<{ clinicId: string; scheduled: number; error?: string }[]> {
  if (!reminderQueueEnabled()) return [];
  const clinicIds = [...new Set((await listActiveChannels()).map((channel) => channel.clinicId))];
  const results = [];
  for (const clinicId of clinicIds) {
    try {
      results.push({ clinicId, scheduled: await scheduleUpcomingReminders(clinicId, now) });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      console.error("[reminders-queue] дозапись клиники не удалась", { clinicId, message });
      results.push({ clinicId, scheduled: 0, error: message });
    }
  }
  return results;
}

const wakeupSchema = z.object({
  clinicId: z.string().min(1),
  appointmentId: z.string().min(1),
});

/** Замок рассылки держит другой проход — будильник повторит попытку. */
export class ReminderSweepBusyError extends Error {
  constructor() {
    super("Рассылку напоминаний сейчас ведёт другой проход");
  }
}

/** Потребитель очереди: будильник одной записи. */
export async function processReminderWakeup(
  payload: unknown,
  metadata: Pick<MessageMetadata, "messageId">,
  now = new Date(),
): Promise<void> {
  const parsed = wakeupSchema.safeParse(payload);
  if (!parsed.success) {
    // Повтор не исправит испорченное задание — подтверждаем и пишем в лог.
    console.error("[reminders-queue] будильник не разобран, пропускаю", {
      messageId: metadata.messageId,
    });
    return;
  }
  const { clinicId, appointmentId } = parsed.data;

  const leadHours = await leadHoursOf(clinicId);
  if (leadHours === null) return;
  const appointment = (await dentalRepository.listAppointments(clinicId)).find(
    (item) => item.id === appointmentId,
  );
  if (!appointment || !awaitsReminder(appointment, now)) return;
  const holds = await loadReminderHolds(clinicId);
  if (reminderOnHold(appointment, holds.absences, holds.timeZone)) return;

  // Запись перенесли позже или упреждение уменьшили — звонить рано.
  if (now.getTime() < reminderDueAt(appointment.startsAt, leadHours)) {
    await enqueueWakeup(clinicId, appointment, leadHours, now, holds);
    return;
  }

  const sweep = await runClinicReminderSweep(clinicId, now);
  if (!sweep.ran) throw new ReminderSweepBusyError();
}

/** Политика повторов: занятый замок — через 20 секунд, сбой — нарастающие паузы. */
export function reminderRetry(
  error: unknown,
  metadata: Pick<MessageMetadata, "deliveryCount">,
): RetryDirective {
  if (metadata.deliveryCount >= REMINDER_MAX_DELIVERIES) {
    // Напоминание не потеряно окончательно: следующий тик /api/reminders/run
    // пройдёт по той же записи, если время приёма ещё не наступило.
    console.error("[reminders-queue] будильник не обработан после всех попыток", {
      message: error instanceof Error ? error.message : String(error),
    });
    return { acknowledge: true };
  }
  if (error instanceof ReminderSweepBusyError) return { afterSeconds: BUSY_RETRY_SECONDS };
  return {
    afterSeconds:
      RETRY_DELAYS_SECONDS[metadata.deliveryCount - 1] ?? RETRY_DELAYS_SECONDS.at(-1) ?? 1800,
  };
}
