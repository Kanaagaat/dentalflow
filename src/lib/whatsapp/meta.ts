import { createHmac, timingSafeEqual } from "node:crypto";
import { getConfiguredAgentMode } from "@/lib/agent/agent-mode";
import { attachmentBody, type PatientAttachment } from "@/lib/agent/attachments";
import type { AgentSettings } from "@/lib/domain-types";
import type {
  WhatsAppCategory,
  WhatsAppDeliveryStatus,
} from "@/lib/usage/types";

type AgentMode = AgentSettings["mode"];

const DEFAULT_GRAPH_VERSION = "v23.0";

/**
 * Имя и язык шаблона напоминаний по умолчанию.
 *
 * Лежат здесь, а не в двух файлах порознь: рассылка брала одно значение,
 * диагностика проверяла другое, и «шаблон не задан» соседствовало с реальными
 * отправками под именем по умолчанию.
 */
export const DEFAULT_REMINDER_TEMPLATE = "appointment_reminder_ru";
export const DEFAULT_REMINDER_LANGUAGE = "ru";

export function graphVersion(): string {
  return process.env.WHATSAPP_GRAPH_VERSION?.trim() || DEFAULT_GRAPH_VERSION;
}

export interface WhatsAppRuntimeStatus {
  configured: boolean;
  mode: AgentMode;
  credentials: {
    accessToken: boolean;
    appSecret: boolean;
    graphVersion: boolean;
    phoneNumberId: boolean;
    verifyToken: boolean;
  };
}

export function getWhatsAppRuntimeStatus(
  repositoryMode: AgentMode,
): WhatsAppRuntimeStatus {
  const credentials = {
    accessToken: Boolean(process.env.WHATSAPP_ACCESS_TOKEN?.trim()),
    appSecret: Boolean(process.env.WHATSAPP_APP_SECRET?.trim()),
    graphVersion: Boolean(process.env.WHATSAPP_GRAPH_VERSION?.trim()),
    phoneNumberId: Boolean(process.env.WHATSAPP_PHONE_NUMBER_ID?.trim()),
    verifyToken: Boolean(process.env.WHATSAPP_VERIFY_TOKEN?.trim()),
  };
  return {
    configured: Object.values(credentials).every(Boolean),
    mode: getEffectiveWhatsAppMode(repositoryMode),
    credentials,
  };
}

export function shouldDeliverWhatsAppReply(
  mode: AgentMode,
  alreadyDelivered = false,
): boolean {
  return mode === "automatic" && !alreadyDelivered;
}

/**
 * draft/paused in Vercel is a global safety cap. automatic only initializes a
 * process; it never overrides a pause already present in the repository.
 */
export function getEffectiveWhatsAppMode(repositoryMode: AgentMode): AgentMode {
  const configured = getConfiguredAgentMode();
  return configured === "draft" || configured === "paused"
    ? configured
    : repositoryMode;
}

export type WhatsAppDeliveryResult =
  | { sent: true; wamid?: string }
  | {
      sent: false;
      reason: string;
      /**
       * Что это значит и что делать — по-русски. Выводится только из кода и
       * subcode: текст ответа Meta сюда не попадает, чтобы в логи и в админку
       * не утекали детали провайдера.
       */
      hint?: string;
      status?: number | null;
      metaCode?: number | null;
      metaSubcode?: number | null;
    };

export function isRetryableWhatsAppFailure(
  delivery: WhatsAppDeliveryResult,
): boolean {
  if (delivery.sent) return false;
  return (
    delivery.status === null ||
    delivery.metaCode === 4 ||
    delivery.metaCode === 80007 ||
    delivery.metaCode === 130429 ||
    delivery.status === 429 ||
    (typeof delivery.status === "number" && delivery.status >= 500)
  );
}

interface MetaTextMessage {
  from: string;
  /** Есть только у эха исходящего сообщения: номер пациента. */
  to?: string;
  id: string;
  timestamp: string;
  type: string;
  text?: { body?: string };
  /** Нажатая кнопка или пункт списка из интерактивного сообщения. */
  interactive?: {
    button_reply?: { title?: string };
    list_reply?: { title?: string };
  };
  /** Кнопка быстрого ответа в шаблоне (например, в напоминании). */
  button?: { text?: string };
  image?: { caption?: string };
  video?: { caption?: string };
  document?: { caption?: string };
}

interface MetaWebhookPayload {
  entry?: Array<{
    changes?: Array<{
      value?: {
        metadata?: { phone_number_id?: string };
        contacts?: Array<{ profile?: { name?: string }; wa_id?: string }>;
        messages?: MetaTextMessage[];
        statuses?: Array<{
          id?: string;
          status?: string;
          timestamp?: string;
          pricing?: {
            billable?: boolean;
            pricing_model?: string;
            category?: string;
          };
          errors?: Array<{ code?: number }>;
        }>;
        /**
         * Сообщения, отправленные самим бизнесом, — в том числе набранные
         * вручную в приложении WhatsApp Business.
         *
         * Массив называется `message_echoes`, а поле подписки в настройках
         * вебхука Meta — `smb_message_echoes`: имена не совпадают, и искать в
         * списке нужно именно второе.
         */
        message_echoes?: MetaTextMessage[];
        /**
         * Синхронизация истории переписки из приложения WhatsApp Business при
         * подключении номера в режиме Coexistence. Приходит отдельным полем
         * вебхука `history`, порциями по диапазону дней (`phase`), без
         * гарантии порядка порций (`chunk_order`).
         */
        history?: Array<{
          metadata?: { phase?: number; chunk_order?: number; progress?: number };
          threads?: Array<{
            /** Номер пациента — надёжен независимо от направления сообщения. */
            id?: string;
            messages?: Array<
              MetaTextMessage & {
                history_context?: { status?: string; from_me?: boolean };
              }
            >;
          }>;
        }>;
      };
    }>;
  }>;
}

export interface IncomingWhatsAppMessage {
  externalId: string;
  from: string;
  patientName: string;
  body: string;
  phoneNumberId: string;
  /** Голосовое, фото и прочее, что агент прочитать не может. */
  attachment?: PatientAttachment;
}

const ATTACHMENT_TYPES = new Set<PatientAttachment>([
  "audio",
  "image",
  "video",
  "document",
  "location",
  "contacts",
]);

/**
 * Текст входящего сообщения и вид вложения.
 *
 * Нажатая кнопка — это текст пациента, просто набранный не им. Голосовое,
 * фото, документ — вложение: его кладём в переписку подписью, и агент просит
 * написать текстом. Реакции, стикеры и служебные события ответа не требуют —
 * на поставленный «👍» агент писать не должен.
 */
function readIncoming(
  message: MetaTextMessage,
): { body: string; attachment?: PatientAttachment } | null {
  if (message.type === "text") {
    const body = message.text?.body?.trim();
    return body ? { body } : null;
  }
  if (message.type === "interactive") {
    const title =
      message.interactive?.button_reply?.title?.trim() ||
      message.interactive?.list_reply?.title?.trim();
    return title ? { body: title } : null;
  }
  if (message.type === "button") {
    const text = message.button?.text?.trim();
    return text ? { body: text } : null;
  }
  const kind = message.type as PatientAttachment;
  if (!ATTACHMENT_TYPES.has(kind)) return null;
  const caption =
    kind === "image"
      ? message.image?.caption
      : kind === "video"
        ? message.video?.caption
        : kind === "document"
          ? message.document?.caption
          : undefined;
  return { body: attachmentBody(kind, caption), attachment: kind };
}

/**
 * Исходящее сообщение клиники, о котором Meta сообщила эхом.
 *
 * Нужно ровно для одного: понять, что пациенту ответил живой сотрудник со
 * своего телефона. Пока агент об этом не знает, он продолжает отвечать
 * параллельно с человеком, и пациент получает два разных ответа на один вопрос.
 */
export interface OutgoingWhatsAppEcho {
  externalId: string;
  /** Номер пациента, которому ушло сообщение. */
  to: string;
  body: string;
  phoneNumberId: string;
}

async function whatsappApiFailure(response: Response): Promise<WhatsAppDeliveryResult> {
  const payload = (await response.json().catch(() => null)) as {
    error?: { code?: number; error_subcode?: number };
  } | null;
  const code = payload?.error?.code ?? null;
  const subcode = payload?.error?.error_subcode ?? null;
  return {
    sent: false as const,
    reason: `WhatsApp API returned ${response.status}`,
    hint: describeMetaError(response.status, code, subcode),
    status: response.status,
    metaCode: code,
    metaSubcode: subcode,
  };
}

/**
 * `accessToken` передаёт вызывающий, когда номер принадлежит конкретной клинике:
 * у каждой свой токен в `whatsapp_channels`, и общий токен из окружения писал бы
 * пациентам одной клиники от имени другой. Без аргумента — прежнее поведение,
 * то есть единственный номер из `WHATSAPP_ACCESS_TOKEN`.
 */
async function postWhatsAppMessage(
  phoneNumberId: string,
  payload: unknown,
  accessToken?: string | null,
): Promise<WhatsAppDeliveryResult> {
  // `null` — у канала есть свой токен, но он не расшифровывается. Общий токен
  // из окружения здесь не подставляется: сообщение ушло бы под чужими доступами.
  if (accessToken === null) {
    const hint =
      "Токен номера WhatsApp в базе не расшифровывается: проверьте WHATSAPP_TOKEN_KEY или сохраните токен канала заново.";
    return { sent: false as const, reason: "Channel token is unreadable", hint };
  }
  const token = accessToken?.trim() || process.env.WHATSAPP_ACCESS_TOKEN;
  if (!token || !phoneNumberId) {
    return {
      sent: false as const,
      reason: "Не заданы WHATSAPP_ACCESS_TOKEN или WHATSAPP_PHONE_NUMBER_ID",
      hint: "Не заданы WHATSAPP_ACCESS_TOKEN или WHATSAPP_PHONE_NUMBER_ID",
    };
  }

  let response: Response;
  try {
    response = await fetch(
      `https://graph.facebook.com/${graphVersion()}/${encodeURIComponent(phoneNumberId)}/messages`,
      {
        method: "POST",
        headers: {
          authorization: `Bearer ${token}`,
          "content-type": "application/json",
        },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(10_000),
      },
    );
  } catch (error) {
    return {
      sent: false as const,
      reason:
        error instanceof DOMException && error.name === "TimeoutError"
          ? "WhatsApp API timeout"
          : "WhatsApp API network error",
      hint: "Не удалось связаться с Graph API: сеть недоступна или истёк таймаут. Повторите отправку.",
      status: null,
      metaCode: null,
      metaSubcode: null,
    };
  }

  if (!response.ok) return whatsappApiFailure(response);
  const resultPayload = (await response.json().catch(() => null)) as {
    messages?: Array<{ id?: string }>;
  } | null;
  const wamid = resultPayload?.messages?.[0]?.id?.trim();
  return wamid ? { sent: true as const, wamid } : { sent: true as const };
}

export function verifyMetaSignature(rawBody: string, signature: string | null): boolean {
  const secret = process.env.WHATSAPP_APP_SECRET;
  if (!secret) return process.env.NODE_ENV !== "production";
  if (!signature?.startsWith("sha256=")) return false;
  const expected = `sha256=${createHmac("sha256", secret).update(rawBody).digest("hex")}`;
  const providedBuffer = Buffer.from(signature);
  const expectedBuffer = Buffer.from(expected);
  return (
    providedBuffer.length === expectedBuffer.length &&
    timingSafeEqual(providedBuffer, expectedBuffer)
  );
}

export function extractTextMessages(rawPayload: unknown): IncomingWhatsAppMessage[] {
  if (!rawPayload || typeof rawPayload !== "object") return [];
  const payload = rawPayload as MetaWebhookPayload;
  const result: IncomingWhatsAppMessage[] = [];
  for (const entry of payload.entry ?? []) {
    for (const change of entry.changes ?? []) {
      const value = change.value;
      const name = value?.contacts?.[0]?.profile?.name ?? "Пациент WhatsApp";
      const phoneNumberId = value?.metadata?.phone_number_id ?? "";
      for (const message of value?.messages ?? []) {
        const incoming = readIncoming(message);
        if (!incoming || !message.id || !message.from) continue;
        result.push({
          externalId: message.id,
          from: message.from,
          patientName: name,
          body: incoming.body,
          phoneNumberId,
          ...(incoming.attachment ? { attachment: incoming.attachment } : {}),
        });
      }
    }
  }
  return result;
}

/**
 * Эхо исходящих сообщений клиники.
 *
 * Пустой список — обычное дело. Поле `smb_message_echoes` подписывается в
 * настройках вебхука Meta отдельно и существует только у номеров в режиме
 * Coexistence: у обычного номера Cloud API приложение WhatsApp Business
 * отключено, и писать оттуда некому. Без подписки эта ветка просто молчит.
 */
export function extractOutgoingEchoes(rawPayload: unknown): OutgoingWhatsAppEcho[] {
  if (!rawPayload || typeof rawPayload !== "object") return [];
  const payload = rawPayload as MetaWebhookPayload;
  const result: OutgoingWhatsAppEcho[] = [];
  for (const entry of payload.entry ?? []) {
    for (const change of entry.changes ?? []) {
      const value = change.value;
      const phoneNumberId = value?.metadata?.phone_number_id ?? "";
      for (const message of value?.message_echoes ?? []) {
        const body = message.text?.body?.trim();
        const to = message.to?.trim();
        if (message.type !== "text" || !body || !to) continue;
        result.push({ externalId: message.id, to, body, phoneNumberId });
      }
    }
  }
  return result;
}

export interface IncomingHistoryMessage {
  externalId: string;
  phoneNumberId: string;
  /** Номер пациента из `threads[].id` — надёжен независимо от направления. */
  patientPhone: string;
  role: "patient" | "staff";
  body: string;
  /** Исходная дата сообщения из телефона, а не время получения вебхука. */
  occurredAt: string;
  /** Диапазон дней синхронизации: 0 (0–1), 1 (1–90), 2 (90–180). Для логов. */
  phase: number | null;
  /** Процент готовности порции синхронизации. Для логов. */
  progress: number | null;
}

/**
 * История переписки из приложения WhatsApp Business, присланная Meta при
 * подключении номера в режиме Coexistence.
 *
 * Порции синхронизации могут прийти не по порядку (`chunk_order` в самом
 * вебхуке не гарантирует последовательность) и растянуться на дни — поэтому
 * каждое сообщение несёт собственную дату (`occurredAt` из `timestamp`), а не
 * дату получения вебхука: от неё зависит порядок показа в переписке.
 *
 * Как и `messages`/`message_echoes`, разбирается только текст: остальные типы
 * (фото, голосовые, документы) в диалог пока не попадают — то же ограничение,
 * что и для живых сообщений.
 */
export function extractHistoryMessages(rawPayload: unknown): IncomingHistoryMessage[] {
  if (!rawPayload || typeof rawPayload !== "object") return [];
  const payload = rawPayload as MetaWebhookPayload;
  const result: IncomingHistoryMessage[] = [];
  for (const entry of payload.entry ?? []) {
    for (const change of entry.changes ?? []) {
      const phoneNumberId = change.value?.metadata?.phone_number_id ?? "";
      for (const batch of change.value?.history ?? []) {
        const phase =
          typeof batch.metadata?.phase === "number" ? batch.metadata.phase : null;
        const progress =
          typeof batch.metadata?.progress === "number" ? batch.metadata.progress : null;
        for (const thread of batch.threads ?? []) {
          const patientPhone = thread.id?.trim();
          if (!patientPhone) continue;
          for (const message of thread.messages ?? []) {
            const body = message.text?.body?.trim();
            if (message.type !== "text" || !body || !message.id) continue;
            // `to` присутствует только у сообщений, отправленных бизнесом;
            // `history_context.from_me`, когда есть, надёжнее.
            const fromBusiness =
              message.history_context?.from_me ?? Boolean(message.to?.trim());
            const timestamp = Number(message.timestamp);
            const occurredAt =
              Number.isFinite(timestamp) && timestamp > 0
                ? new Date(timestamp * 1_000).toISOString()
                : new Date().toISOString();
            result.push({
              externalId: message.id,
              phoneNumberId,
              patientPhone,
              role: fromBusiness ? "staff" : "patient",
              body,
              occurredAt,
              phase,
              progress,
            });
          }
        }
      }
    }
  }
  return result;
}

export interface WhatsAppStatusEvent {
  wamid: string;
  phoneNumberId: string;
  status: WhatsAppDeliveryStatus;
  category: WhatsAppCategory;
  billable: boolean | null;
  occurredAt: string;
  /** Ограниченный набор технических полей — без текста и номера пациента. */
  metadata: Record<string, string | number | boolean | null>;
}

const DELIVERY_STATUSES = new Set<WhatsAppDeliveryStatus>([
  "sent",
  "delivered",
  "read",
  "failed",
]);

function whatsappCategory(value: string | undefined): WhatsAppCategory {
  return value === "service" ||
    value === "utility" ||
    value === "marketing" ||
    value === "authentication"
    ? value
    : "unknown";
}

/** Извлекает только delivery/pricing поля; пациентские данные не копируются. */
export function extractStatusEvents(rawPayload: unknown): WhatsAppStatusEvent[] {
  if (!rawPayload || typeof rawPayload !== "object") return [];
  const payload = rawPayload as MetaWebhookPayload;
  const result: WhatsAppStatusEvent[] = [];
  for (const entry of payload.entry ?? []) {
    for (const change of entry.changes ?? []) {
      const phoneNumberId = change.value?.metadata?.phone_number_id?.trim() ?? "";
      for (const item of change.value?.statuses ?? []) {
        const wamid = item.id?.trim() ?? "";
        const status = item.status as WhatsAppDeliveryStatus | undefined;
        if (!wamid || !phoneNumberId || !status || !DELIVERY_STATUSES.has(status)) continue;
        const timestamp = Number(item.timestamp);
        const occurredAt = Number.isFinite(timestamp) && timestamp > 0
          ? new Date(timestamp * 1_000).toISOString()
          : new Date().toISOString();
        const metadata: WhatsAppStatusEvent["metadata"] = {};
        if (item.pricing?.pricing_model) {
          metadata.pricingModel = item.pricing.pricing_model.slice(0, 80);
        }
        if (item.pricing?.category) {
          metadata.providerCategory = item.pricing.category.slice(0, 80);
        }
        const errorCode = item.errors?.[0]?.code;
        if (typeof errorCode === "number") metadata.errorCode = errorCode;
        result.push({
          wamid,
          phoneNumberId,
          status,
          category: whatsappCategory(item.pricing?.category),
          billable:
            typeof item.pricing?.billable === "boolean" ? item.pricing.billable : null,
          occurredAt,
          metadata,
        });
      }
    }
  }
  return result;
}

export async function sendWhatsAppText(
  to: string,
  body: string,
  phoneNumberId: string,
  accessToken?: string | null,
) {
  return postWhatsAppMessage(
    phoneNumberId,
    {
      messaging_product: "whatsapp",
      recipient_type: "individual",
      to,
      type: "text",
      text: { preview_url: false, body },
    },
    accessToken,
  );
}

export async function sendWhatsAppTemplate(input: {
  to: string;
  phoneNumberId: string;
  templateName: string;
  languageCode: string;
  bodyParameters: string[];
  accessToken?: string | null;
}) {
  if (!input.phoneNumberId || !input.templateName) {
    return { sent: false, reason: "WhatsApp template credentials are not configured" };
  }
  if (input.to.includes("*") || input.to.replace(/\D/g, "").length < 10) {
    return { sent: false, reason: "Patient phone is masked or invalid" };
  }
  return postWhatsAppMessage(
    input.phoneNumberId,
    {
      messaging_product: "whatsapp",
      recipient_type: "individual",
      to: input.to.replace(/\D/g, ""),
      type: "template",
      template: {
        name: input.templateName,
        language: { code: input.languageCode },
        components: [
          {
            type: "body",
            parameters: input.bodyParameters.map((text) => ({ type: "text", text })),
          },
        ],
      },
    },
    input.accessToken,
  );
}

/* ------------------------------------------------------------------ */
/* Разбор ошибок Meta, диагностика и управление номером                */
/* ------------------------------------------------------------------ */

/**
 * Одно предложение: что случилось и что сделать. Выводится только из кода и
 * subcode — текст ответа Meta сюда не попадает.
 */
export function describeMetaError(
  status: number,
  code: number | null,
  subcode: number | null,
): string {
  if (code === 190) {
    if (subcode === 463) {
      return "Токен Meta истёк. Нужен постоянный токен System User (Business Manager → Users → System users → Generate token, права whatsapp_business_messaging и whatsapp_business_management).";
    }
    if (subcode === 467) {
      return "Токен Meta недействителен: сессия отозвана. Выпустите новый постоянный токен System User.";
    }
    return "Токен Meta не принят (OAuth 190). Пользовательский токен живёт 60 дней и умирает; нужен постоянный токен System User.";
  }
  if (code === 200 || code === 10 || code === 3) {
    return "У токена нет прав на этот вызов. Нужны whatsapp_business_messaging и whatsapp_business_management, а System User должен иметь доступ к WABA и номеру.";
  }
  if (code === 33) {
    return "Объект недоступен для этого токена: обычно неверный WHATSAPP_PHONE_NUMBER_ID или номер принадлежит другому бизнес-аккаунту.";
  }
  if (code === 100) {
    return "Meta не принял параметры запроса. Проверьте номер получателя в международном формате без плюса и идентификатор номера отправителя.";
  }
  if (code === 131030) {
    return "Номер получателя не в списке разрешённых. У тестового номера Meta можно писать только пяти проверенным номерам: добавьте получателя в Meta → WhatsApp → API Setup → To.";
  }
  if (code === 131047) {
    return "Окно в 24 часа закрыто: свободный текст можно отправлять только в течение 24 часов после сообщения пациента. Дальше — только утверждённый шаблон.";
  }
  if (code === 131026) {
    return "Сообщение не доставлено: номер получателя не зарегистрирован в WhatsApp или не может принимать сообщения.";
  }
  if (code === 133005) {
    return "PIN двухшаговой проверки не совпал с заданным ранее. Если PIN утерян, сбросьте его в WhatsApp Manager → Phone numbers → Two-step verification.";
  }
  if (code === 133006) {
    return "Номер требует повторного подтверждения кодом перед регистрацией. Запустите npm run whatsapp:register.";
  }
  if (code === 133008 || code === 133009) {
    return "Слишком много попыток ввода PIN. Meta временно блокирует регистрацию — повторите позже.";
  }
  if (code === 133015) {
    return "Номер снимается с регистрации. Дождитесь завершения и повторите npm run whatsapp:register.";
  }
  if (code === 133010 || code === 133000) {
    return "Номер отправителя не зарегистрирован в Cloud API. Выполните регистрацию номера с PIN: npm run whatsapp:register.";
  }
  if (code === 132000 || code === 132001 || code === 132012 || code === 132015) {
    return "Проблема с шаблоном: имя, язык или число переменных не совпадают с утверждённым шаблоном в Meta.";
  }
  if (code === 4 || code === 80007 || code === 130429) {
    return "Достигнут лимит запросов Meta. Повторите позже.";
  }
  if (status === 401 || status === 403) {
    return "Meta отклонил авторизацию. Проверьте токен и права доступа System User.";
  }
  if (status >= 500) {
    return "Сбой на стороне Meta. Повторите отправку позже.";
  }
  return "Meta отклонил запрос. Подробности — в полях code и message.";
}

export interface MetaError {
  status: number;
  code: number | null;
  subcode: number | null;
  type: string | null;
  /**
   * Текст ответа Meta. В отличие от пути доставки, здесь он нужен: эти вызовы
   * делает владелец из терминала или из закрытой диагностики, и без исходного
   * сообщения ошибку не разобрать.
   */
  message: string | null;
  traceId: string | null;
  hint: string;
}

export type GraphResult<T> = { ok: true; data: T } | { ok: false; error: MetaError };

export function formatMetaError(error: MetaError): string {
  const parts = [error.hint];
  if (error.code !== null) {
    parts.push(`Код Meta ${error.code}${error.subcode ? `/${error.subcode}` : ""}.`);
  }
  if (error.message) parts.push(error.message);
  return parts.join(" ");
}

async function parseMetaError(response: Response): Promise<MetaError> {
  const payload = (await response.json().catch(() => null)) as {
    error?: Record<string, unknown>;
  } | null;
  const error = payload?.error ?? {};
  const code = typeof error.code === "number" ? error.code : null;
  const subcode = typeof error.error_subcode === "number" ? error.error_subcode : null;
  return {
    status: response.status,
    code,
    subcode,
    type: typeof error.type === "string" ? error.type : null,
    message: typeof error.message === "string" ? error.message : null,
    traceId: typeof error.fbtrace_id === "string" ? error.fbtrace_id : null,
    hint: describeMetaError(response.status, code, subcode),
  };
}

interface GraphCallOptions {
  method?: "GET" | "POST";
  path: string;
  body?: Record<string, unknown>;
  timeoutMs?: number;
  accessToken?: string;
}

/** Управляющие вызовы Graph API: диагностика и регистрация номера. */
export async function graphCall<T = Record<string, unknown>>(
  options: GraphCallOptions,
): Promise<GraphResult<T>> {
  const token = options.accessToken ?? process.env.WHATSAPP_ACCESS_TOKEN;
  if (!token) {
    return {
      ok: false,
      error: {
        status: 0,
        code: null,
        subcode: null,
        type: null,
        message: null,
        traceId: null,
        hint: "WHATSAPP_ACCESS_TOKEN не задан.",
      },
    };
  }

  let response: Response;
  try {
    response = await fetch(`https://graph.facebook.com/${graphVersion()}/${options.path}`, {
      method: options.method ?? "GET",
      headers: {
        authorization: `Bearer ${token}`,
        ...(options.body ? { "content-type": "application/json" } : {}),
      },
      body: options.body ? JSON.stringify(options.body) : undefined,
      signal: AbortSignal.timeout(options.timeoutMs ?? 10_000),
    });
  } catch (cause) {
    return {
      ok: false,
      error: {
        status: 0,
        code: null,
        subcode: null,
        type: null,
        message: cause instanceof Error ? cause.message : String(cause),
        traceId: null,
        hint: "Не удалось связаться с Graph API: сеть недоступна или истёк таймаут.",
      },
    };
  }

  if (!response.ok) return { ok: false, error: await parseMetaError(response) };
  try {
    return { ok: true, data: (await response.json()) as T };
  } catch {
    return { ok: true, data: {} as T };
  }
}

export interface PhoneNumberInfo {
  id?: string;
  display_phone_number?: string;
  verified_name?: string;
  quality_rating?: string;
  platform_type?: string;
  code_verification_status?: string;
  name_status?: string;
  status?: string;
}

/** Без аргумента проверяет токен из окружения, с аргументом — кандидата. */
export function checkAccessToken(accessToken?: string) {
  return graphCall<{ id?: string; name?: string }>({ path: "me?fields=id,name", accessToken });
}

/** Тип и срок жизни токена: сюда упирается «токен снова истёк». */
export function debugAccessToken(candidate?: string) {
  const token = candidate ?? process.env.WHATSAPP_ACCESS_TOKEN ?? "";
  const appId = process.env.WHATSAPP_APP_ID?.trim();
  const appSecret = process.env.WHATSAPP_APP_SECRET?.trim();
  return graphCall<{
    data?: {
      type?: string;
      app_id?: string;
      application?: string;
      expires_at?: number;
      data_access_expires_at?: number;
      is_valid?: boolean;
      scopes?: string[];
    };
  }>({
    path: `debug_token?input_token=${encodeURIComponent(token)}`,
    accessToken: appId && appSecret ? `${appId}|${appSecret}` : token,
  });
}

export function getPhoneNumberInfo(phoneNumberId: string) {
  return graphCall<PhoneNumberInfo>({
    path: `${encodeURIComponent(phoneNumberId)}?fields=id,display_phone_number,verified_name,quality_rating,platform_type,code_verification_status,name_status,status`,
  });
}

export function listPhoneNumbers(businessAccountId: string, accessToken?: string) {
  return graphCall<{ data?: PhoneNumberInfo[] }>({
    path: `${encodeURIComponent(businessAccountId)}/phone_numbers?fields=id,display_phone_number,verified_name,quality_rating,platform_type,code_verification_status,name_status,status`,
    accessToken,
  });
}

export function getSubscribedApps(businessAccountId: string) {
  return graphCall<{
    data?: Array<{ whatsapp_business_api_data?: { id?: string; name?: string } }>;
  }>({ path: `${encodeURIComponent(businessAccountId)}/subscribed_apps` });
}

export function subscribeApp(businessAccountId: string) {
  return graphCall<{ success?: boolean }>({
    method: "POST",
    path: `${encodeURIComponent(businessAccountId)}/subscribed_apps`,
  });
}

/** Добавляет номер в WABA. Возвращает id номера для дальнейших шагов. */
export function addPhoneNumber(input: {
  businessAccountId: string;
  countryCode: string;
  phoneNumber: string;
  verifiedName: string;
}) {
  return graphCall<{ id?: string }>({
    method: "POST",
    path: `${encodeURIComponent(input.businessAccountId)}/phone_numbers`,
    body: {
      cc: input.countryCode,
      phone_number: input.phoneNumber,
      verified_name: input.verifiedName,
    },
  });
}

export function requestVerificationCode(input: {
  phoneNumberId: string;
  method: "SMS" | "VOICE";
  locale: string;
}) {
  return graphCall<{ success?: boolean }>({
    method: "POST",
    path: `${encodeURIComponent(input.phoneNumberId)}/request_code`,
    body: { code_method: input.method, locale: input.locale },
  });
}

export function verifyCode(phoneNumberId: string, code: string) {
  return graphCall<{ success?: boolean }>({
    method: "POST",
    path: `${encodeURIComponent(phoneNumberId)}/verify_code`,
    body: { code },
  });
}

/** Завершает регистрацию номера в Cloud API с PIN двухшаговой проверки. */
export function registerPhoneNumber(phoneNumberId: string, pin: string) {
  return graphCall<{ success?: boolean }>({
    method: "POST",
    path: `${encodeURIComponent(phoneNumberId)}/register`,
    body: { messaging_product: "whatsapp", pin },
  });
}
