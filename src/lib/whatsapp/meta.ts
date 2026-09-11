import { createHmac, timingSafeEqual } from "node:crypto";

/**
 * Meta Cloud API adapter.
 *
 * The important part is not the happy path — it is the failure path. A Cloud API
 * call that fails returns a JSON body with `error.code`, `error.error_subcode`
 * and `fbtrace_id`; throwing that away and reporting "returned 401" is what
 * turns an expired token into two days of guessing. Every call here keeps the
 * codes and translates them into one Russian sentence with the actual fix.
 */

const DEFAULT_GRAPH_VERSION = "v23.0";

interface MetaTextMessage {
  from: string;
  id: string;
  timestamp: string;
  type: string;
  text?: { body?: string };
}

interface MetaWebhookPayload {
  entry?: Array<{
    changes?: Array<{
      value?: {
        metadata?: { phone_number_id?: string };
        contacts?: Array<{ profile?: { name?: string }; wa_id?: string }>;
        messages?: MetaTextMessage[];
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
}

export interface MetaError {
  status: number;
  code: number | null;
  subcode: number | null;
  type: string | null;
  message: string | null;
  traceId: string | null;
  /** Что это значит и что делать — по-русски, для админки и логов. */
  hint: string;
}

export type SendResult =
  | { sent: true; messageId: string | null }
  | { sent: false; reason: string; error?: MetaError };

export function graphVersion(): string {
  return process.env.WHATSAPP_GRAPH_VERSION || DEFAULT_GRAPH_VERSION;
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
        const body = message.text?.body?.trim();
        if (message.type !== "text" || !body) continue;
        result.push({
          externalId: message.id,
          from: message.from,
          patientName: name,
          body,
          phoneNumberId,
        });
      }
    }
  }
  return result;
}

/** Одно предложение: что случилось и что сделать. */
export function describeMetaError(
  status: number,
  code: number | null,
  subcode: number | null,
): string {
  if (code === 190) {
    if (subcode === 463) {
      return "Токен Meta истёк. Нужен постоянный токен System User (WhatsApp Business Manager → Users → System users → Generate token, права whatsapp_business_messaging и whatsapp_business_management).";
    }
    if (subcode === 467) {
      return "Токен Meta недействителен: сессия отозвана. Выпустите новый постоянный токен System User.";
    }
    return "Токен Meta не принят (OAuth 190). Проверьте WHATSAPP_ACCESS_TOKEN: временные токены живут 24 часа, нужен постоянный токен System User.";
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
    return "Номер получателя не в списке разрешённых. У тестового номера Meta можно писать только пяти проверенным номерам: добавьте получателя в WhatsApp Manager → Phone numbers → тестовый номер → To.";
  }
  if (code === 131047) {
    return "Окно в 24 часа закрыто: свободный текст можно отправлять только в течение 24 часов после сообщения пациента. Дальше — только утверждённый шаблон.";
  }
  if (code === 131026) {
    return "Сообщение не доставлено: номер получателя не зарегистрирован в WhatsApp или не может принимать сообщения.";
  }
  if (code === 133005) {
    return "PIN двухшаговой проверки не совпал с заданным ранее. Если PIN утерян, сбросьте его в WhatsApp Manager → Phone numbers → Two-step verification и повторите npm run whatsapp:register.";
  }
  if (code === 133006) {
    return "Номер требует повторного подтверждения кодом перед регистрацией. Запустите npm run whatsapp:register и введите новый код из SMS.";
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

async function parseMetaError(response: Response): Promise<MetaError> {
  let payload: unknown = null;
  try {
    payload = await response.json();
  } catch {
    payload = null;
  }
  const error =
    payload && typeof payload === "object" && "error" in payload
      ? ((payload as { error: Record<string, unknown> }).error ?? {})
      : {};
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

export function formatMetaError(error: MetaError): string {
  const parts = [error.hint];
  if (error.code !== null) {
    parts.push(`Код Meta ${error.code}${error.subcode ? `/${error.subcode}` : ""}.`);
  }
  if (error.message) parts.push(error.message);
  return parts.join(" ");
}

interface GraphCallOptions {
  method?: "GET" | "POST";
  path: string;
  body?: Record<string, unknown>;
  token?: string;
  timeoutMs?: number;
}

export type GraphResult<T> =
  | { ok: true; data: T }
  | { ok: false; error: MetaError };

/** Единственное место, где приложение разговаривает с Graph API. */
export async function graphCall<T = Record<string, unknown>>(
  options: GraphCallOptions,
): Promise<GraphResult<T>> {
  const token = options.token ?? process.env.WHATSAPP_ACCESS_TOKEN;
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

  const url = `https://graph.facebook.com/${graphVersion()}/${options.path}`;
  let response: Response;
  try {
    response = await fetch(url, {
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

export async function sendWhatsAppText(
  to: string,
  body: string,
  phoneNumberId: string,
): Promise<SendResult> {
  const numberId = phoneNumberId || process.env.WHATSAPP_PHONE_NUMBER_ID || "";
  if (!process.env.WHATSAPP_ACCESS_TOKEN || !numberId) {
    return { sent: false, reason: "Не заданы WHATSAPP_ACCESS_TOKEN или WHATSAPP_PHONE_NUMBER_ID" };
  }

  const result = await graphCall<{ messages?: Array<{ id?: string }> }>({
    method: "POST",
    path: `${encodeURIComponent(numberId)}/messages`,
    body: {
      messaging_product: "whatsapp",
      recipient_type: "individual",
      to: to.replace(/\D/g, ""),
      type: "text",
      text: { preview_url: false, body },
    },
  });

  if (!result.ok) {
    return { sent: false, reason: formatMetaError(result.error), error: result.error };
  }
  return { sent: true, messageId: result.data.messages?.[0]?.id ?? null };
}

export async function sendWhatsAppTemplate(input: {
  to: string;
  phoneNumberId: string;
  templateName: string;
  languageCode: string;
  bodyParameters: string[];
}): Promise<SendResult> {
  const numberId = input.phoneNumberId || process.env.WHATSAPP_PHONE_NUMBER_ID || "";
  if (!process.env.WHATSAPP_ACCESS_TOKEN || !numberId || !input.templateName) {
    return { sent: false, reason: "Не заданы токен, идентификатор номера или имя шаблона" };
  }
  if (input.to.includes("*") || input.to.replace(/\D/g, "").length < 10) {
    return { sent: false, reason: "Телефон пациента замаскирован или некорректен" };
  }

  const result = await graphCall<{ messages?: Array<{ id?: string }> }>({
    method: "POST",
    path: `${encodeURIComponent(numberId)}/messages`,
    body: {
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
  });

  if (!result.ok) {
    return { sent: false, reason: formatMetaError(result.error), error: result.error };
  }
  return { sent: true, messageId: result.data.messages?.[0]?.id ?? null };
}

/* ------------------------------------------------------------------ */
/* Управление номером: проверка токена, регистрация, подписка webhook  */
/* ------------------------------------------------------------------ */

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

export function checkAccessToken() {
  return graphCall<{ id?: string; name?: string }>({ path: "me?fields=id,name" });
}

export function getPhoneNumberInfo(phoneNumberId: string) {
  return graphCall<PhoneNumberInfo>({
    path: `${encodeURIComponent(phoneNumberId)}?fields=id,display_phone_number,verified_name,quality_rating,platform_type,code_verification_status,name_status,status`,
  });
}

export function listPhoneNumbers(businessAccountId: string) {
  return graphCall<{ data?: PhoneNumberInfo[] }>({
    path: `${encodeURIComponent(businessAccountId)}/phone_numbers?fields=id,display_phone_number,verified_name,quality_rating,platform_type,code_verification_status,name_status,status`,
  });
}

export function getSubscribedApps(businessAccountId: string) {
  return graphCall<{ data?: Array<{ whatsapp_business_api_data?: { id?: string; name?: string } }> }>(
    { path: `${encodeURIComponent(businessAccountId)}/subscribed_apps` },
  );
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

/** Просит Meta прислать код подтверждения на номер. */
export function requestVerificationCode(input: {
  phoneNumberId: string;
  method: "SMS" | "VOICE";
  language: string;
}) {
  return graphCall<{ success?: boolean }>({
    method: "POST",
    path: `${encodeURIComponent(input.phoneNumberId)}/request_code`,
    body: { code_method: input.method, language: input.language },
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
