import { PRIMARY_CLINIC_ID } from "@/lib/data/clinic";
import { hasDatabase, query, queryOne } from "@/lib/db/client";
import {
  DEFAULT_REMINDER_LANGUAGE,
  DEFAULT_REMINDER_TEMPLATE,
} from "@/lib/whatsapp/meta";
import { decryptToken, encryptToken } from "@/lib/whatsapp/token-crypto";

/**
 * Реестр номеров WhatsApp: какой клинике принадлежит номер, приславший событие.
 *
 * Meta шлёт все номера одного приложения в один вебхук, различая их только полем
 * `phone_number_id`. Пока клиника была одна, его можно было игнорировать и брать
 * клинику из константы. С двумя клиниками эта константа — уже утечка: сообщение
 * пациента одной клиники попало бы в диалоги другой.
 */

export interface WhatsAppChannel {
  phoneNumberId: string;
  clinicId: string;
  wabaId: string;
  displayPhone: string;
  /**
   * Расшифрованный токен либо null — тогда отправка идёт под общим
   * `WHATSAPP_ACCESS_TOKEN`. Наружу токен отдаётся только тем, кто сразу его
   * отправляет; в логи и в ответы API он не попадает.
   */
  accessToken: string | null;
  /**
   * В базе лежит токен, но расшифровать его не удалось: ключ
   * `WHATSAPP_TOKEN_KEY` сменили, не задали или строка повреждена. Такой канал
   * не пишет вовсе — подставить общий токен из окружения значило бы молча
   * отправить пациенту сообщение под чужими доступами.
   */
  tokenUnreadable: boolean;
  reminderTemplate: string;
  reminderLanguage: string;
  status: "active" | "paused";
}

interface ChannelRow {
  phone_number_id: string;
  clinic_id: string;
  waba_id: string;
  display_phone: string;
  access_token_encrypted: string;
  reminder_template: string;
  reminder_language: string;
  status: "active" | "paused";
}

const COLUMNS = `phone_number_id, clinic_id, waba_id, display_phone,
                 access_token_encrypted, reminder_template, reminder_language, status`;

function toChannel(row: ChannelRow): WhatsAppChannel {
  const accessToken = decryptToken(row.access_token_encrypted);
  return {
    phoneNumberId: row.phone_number_id,
    clinicId: row.clinic_id,
    wabaId: row.waba_id,
    displayPhone: row.display_phone,
    accessToken,
    tokenUnreadable: Boolean(row.access_token_encrypted) && accessToken === null,
    reminderTemplate: row.reminder_template,
    reminderLanguage: row.reminder_language,
    status: row.status,
  };
}

/**
 * Токен для отправки от имени канала.
 *
 * `undefined` — у канала своего токена нет, работает общий из окружения.
 * `null` — свой токен есть, но не расшифровывается: отправлять нельзя.
 */
export function sendingToken(channel: WhatsAppChannel): string | null | undefined {
  if (channel.tokenUnreadable) return null;
  return channel.accessToken ?? undefined;
}

/** Код Postgres для «таблицы не существует». */
const UNDEFINED_TABLE = "42P01";

/**
 * Запрос к реестру, переживающий отсутствие таблицы.
 *
 * Выкатка кода и миграция базы — два разных действия, и между ними есть
 * промежуток. Без этой обёртки приложение в этом промежутке отвечало бы 500 на
 * каждое входящее сообщение: пациенты писали бы в тишину, пока кто-нибудь не
 * запустит `npm run db:migrate`. С ней номер из окружения продолжает работать
 * как раньше, а в логах стоит понятная причина.
 *
 * Глушится ровно один код ошибки. Всё остальное — сбой связи, права, синтаксис —
 * пробрасывается: молча проглоченная ошибка базы здесь означала бы, что
 * сообщения второй клиники тихо уходят в первую.
 */
async function fromRegistry<T>(run: () => Promise<T>, fallback: T): Promise<T> {
  try {
    return await run();
  } catch (error) {
    if ((error as { code?: string })?.code !== UNDEFINED_TABLE) throw error;
    console.warn(
      "[whatsapp] таблицы whatsapp_channels нет — работает номер из окружения. " +
        "Примените схему: npm run db:migrate",
    );
    return fallback;
  }
}

/**
 * Канал, описанный переменными окружения, — та самая единственная клиника,
 * которая работала до появления реестра.
 *
 * Нужен, чтобы выкатка этой версии не потребовала одновременной регистрации
 * номера в базе: пока строки нет, номер из `WHATSAPP_PHONE_NUMBER_ID` продолжает
 * обслуживать `clinic_main` ровно как раньше.
 */
function environmentChannel(): WhatsAppChannel | null {
  const phoneNumberId = process.env.WHATSAPP_PHONE_NUMBER_ID?.trim();
  if (!phoneNumberId) return null;
  return {
    phoneNumberId,
    clinicId: PRIMARY_CLINIC_ID,
    wabaId: process.env.WHATSAPP_BUSINESS_ACCOUNT_ID?.trim() ?? "",
    displayPhone: "",
    accessToken: null,
    tokenUnreadable: false,
    reminderTemplate:
      process.env.WHATSAPP_REMINDER_TEMPLATE_NAME?.trim() || DEFAULT_REMINDER_TEMPLATE,
    reminderLanguage:
      process.env.WHATSAPP_REMINDER_LANGUAGE?.trim() || DEFAULT_REMINDER_LANGUAGE,
    status: "active",
  };
}

/**
 * Находит клинику по номеру, приславшему сообщение.
 *
 * Возвращает null для незнакомого номера — и это главное правило модуля.
 * Подставлять сюда клинику по умолчанию нельзя: чужой номер, случайно
 * подписанный на тот же вебхук, вылил бы переписку своих пациентов в чужую
 * админку. Лучше не ответить, чем ответить не от того имени.
 *
 * Единственное исключение — номер из окружения: он принадлежал `clinic_main`
 * ещё до реестра, и запись в базе для него не обязательна.
 */
export async function resolveChannel(
  phoneNumberId: string,
): Promise<WhatsAppChannel | null> {
  const id = phoneNumberId.trim();
  if (!id) return null;

  if (hasDatabase()) {
    const row = await fromRegistry(
      () =>
        queryOne<ChannelRow>(
          `select ${COLUMNS} from whatsapp_channels where phone_number_id = $1`,
          [id],
        ),
      null,
    );
    if (row) return toChannel(row);
  }

  const fallback = environmentChannel();
  return fallback && fallback.phoneNumberId === id ? fallback : null;
}

/**
 * Активные каналы — по одному проходу рассылки напоминаний на каждый.
 *
 * Клиника без канала в список не попадает: слать напоминания ей всё равно
 * нечем, а тихий проход по ней только тратил бы запросы к базе.
 */
export async function listActiveChannels(): Promise<WhatsAppChannel[]> {
  if (!hasDatabase()) {
    const fallback = environmentChannel();
    return fallback ? [fallback] : [];
  }

  const rows = await fromRegistry(
    () =>
      query<ChannelRow>(
        `select ${COLUMNS} from whatsapp_channels
          where status = 'active' order by clinic_id, created_at`,
      ),
    [] as ChannelRow[],
  );
  if (rows.length > 0) return rows.map(toChannel);

  // Реестр ещё не заполнен — работает установка, выкаченная до этой версии.
  const fallback = environmentChannel();
  return fallback ? [fallback] : [];
}

/**
 * Номер, с которого клиника пишет сама — из админки или напоминанием.
 *
 * У входящего сообщения номер известен из события Meta, а у исходящего по
 * инициативе клиники его выбирать неоткуда. Берётся первый активный канал:
 * почти у всех клиник он единственный, а порядок по `created_at` делает выбор
 * устойчивым — иначе номер отправителя менялся бы от запроса к запросу.
 */
export async function primaryChannel(
  clinicId: string,
): Promise<WhatsAppChannel | null> {
  if (hasDatabase()) {
    const row = await fromRegistry(
      () =>
        queryOne<ChannelRow>(
          `select ${COLUMNS} from whatsapp_channels
            where clinic_id = $1 and status = 'active'
            order by created_at limit 1`,
          [clinicId],
        ),
      null,
    );
    if (row) return toChannel(row);
  }

  const fallback = environmentChannel();
  return fallback && fallback.clinicId === clinicId ? fallback : null;
}

export async function listChannels(clinicId?: string): Promise<WhatsAppChannel[]> {
  if (!hasDatabase()) return [];
  const rows = clinicId
    ? await query<ChannelRow>(
        `select ${COLUMNS} from whatsapp_channels
          where clinic_id = $1 order by created_at`,
        [clinicId],
      )
    : await query<ChannelRow>(
        `select ${COLUMNS} from whatsapp_channels order by clinic_id, created_at`,
      );
  return rows.map(toChannel);
}

/**
 * Заводит или обновляет номер клиники.
 *
 * `accessToken` не передан — прежний токен в базе остаётся нетронутым; передана
 * пустая строка — токен стирается, и канал возвращается на общий из окружения.
 * Различать эти два случая приходится потому, что редактирование канала (сменить
 * шаблон напоминания) не должно требовать повторного ввода токена.
 */
export async function upsertChannel(input: {
  phoneNumberId: string;
  clinicId: string;
  wabaId?: string;
  displayPhone?: string;
  accessToken?: string;
  reminderTemplate?: string;
  reminderLanguage?: string;
  status?: "active" | "paused";
}): Promise<WhatsAppChannel> {
  const encrypted =
    input.accessToken === undefined
      ? null
      : input.accessToken.trim()
        ? encryptToken(input.accessToken.trim())
        : "";

  const row = await queryOne<ChannelRow>(
    `insert into whatsapp_channels (
       phone_number_id, clinic_id, waba_id, display_phone,
       access_token_encrypted, reminder_template, reminder_language, status
     ) values ($1, $2, coalesce($3, ''), coalesce($4, ''), coalesce($5, ''),
               coalesce($6, 'appointment_reminder_ru'), coalesce($7, 'ru'),
               coalesce($8, 'active'))
     on conflict (phone_number_id) do update set
       clinic_id              = excluded.clinic_id,
       waba_id                = coalesce($3, whatsapp_channels.waba_id),
       display_phone          = coalesce($4, whatsapp_channels.display_phone),
       access_token_encrypted = coalesce($5, whatsapp_channels.access_token_encrypted),
       reminder_template      = coalesce($6, whatsapp_channels.reminder_template),
       reminder_language      = coalesce($7, whatsapp_channels.reminder_language),
       status                 = coalesce($8, whatsapp_channels.status),
       updated_at             = now()
     returning ${COLUMNS}`,
    [
      input.phoneNumberId.trim(),
      input.clinicId,
      input.wabaId?.trim() ?? null,
      input.displayPhone?.trim() ?? null,
      encrypted,
      input.reminderTemplate?.trim() || null,
      input.reminderLanguage?.trim() || null,
      input.status ?? null,
    ],
  );
  if (!row) throw new Error("Не удалось сохранить канал WhatsApp.");
  return toChannel(row);
}

export async function deleteChannel(phoneNumberId: string): Promise<boolean> {
  const rows = await query<{ phone_number_id: string }>(
    `delete from whatsapp_channels where phone_number_id = $1 returning phone_number_id`,
    [phoneNumberId.trim()],
  );
  return rows.length > 0;
}
