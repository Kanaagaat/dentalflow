/**
 * One command that answers "why does WhatsApp stay silent".
 *
 * Молчание номера в этом проекте бывает по четырём причинам, и ни одна не
 * видна из логов: временный токен, тестовый номер Meta с лимитом в пять
 * получателей, `AGENT_DEFAULT_MODE` в окружении деплоя (он перебивает админку)
 * и режим агента в самой админке. Каждая проверка заканчивается русской
 * фразой с конкретным действием.
 */

import { getConfiguredAgentMode } from "@/lib/agent/agent-mode";
import { dentalRepository, storageMode } from "@/lib/data/repository";
import { PRIMARY_CLINIC_ID } from "@/lib/data/clinic";
import {
  DEFAULT_REMINDER_LANGUAGE,
  DEFAULT_REMINDER_TEMPLATE,
  checkAccessToken,
  debugAccessToken,
  getEffectiveWhatsAppMode,
  getPhoneNumberInfo,
  getSubscribedApps,
  graphCall,
  graphVersion,
  type MetaError,
  type PhoneNumberInfo,
} from "@/lib/whatsapp/meta";

export type CheckStatus = "ok" | "warn" | "fail" | "skip";

export type CheckGroup = "Окружение" | "Meta" | "Агент" | "Хранилище";

export interface DiagnosticCheck {
  id: string;
  group: CheckGroup;
  title: string;
  status: CheckStatus;
  /** Что видно прямо сейчас. */
  detail: string;
  /** Что сделать, если это не «ok». */
  fix?: string;
}

export interface DiagnosticsReport {
  ok: boolean;
  generatedAt: string;
  summary: string;
  checks: DiagnosticCheck[];
  /** Действия по порядку: сначала то, что полностью блокирует ответы. */
  nextSteps: string[];
  notes: string[];
}

export interface DiagnosticsOptions {
  /** Публичный адрес приложения для проверки webhook снаружи. */
  baseUrl?: string;
  /** Пропустить сетевые вызовы (тесты, offline). */
  skipNetwork?: boolean;
}

/** «1 проблема», «2 проблемы», «5 проблем» — иначе отчёт читается как машинный. */
function plural(count: number, one: string, few: string, many: string): string {
  const mod100 = count % 100;
  const mod10 = count % 10;
  if (mod100 >= 11 && mod100 <= 14) return `${count} ${many}`;
  if (mod10 === 1) return `${count} ${one}`;
  if (mod10 >= 2 && mod10 <= 4) return `${count} ${few}`;
  return `${count} ${many}`;
}

function maskSecret(value: string): string {
  const size = plural(value.length, "символ", "символа", "символов");
  return `задан (${size})`;
}

/** `detail` — что ответил Meta, `fix` — что делать. */
function metaFailure(error: MetaError): { detail: string; fix: string } {
  const parts: string[] = [];
  if (error.message) parts.push(error.message);
  if (error.code !== null) {
    parts.push(`Код Meta ${error.code}${error.subcode ? `/${error.subcode}` : ""}.`);
  }
  if (error.traceId) parts.push(`fbtrace_id ${error.traceId}.`);
  if (parts.length === 0) parts.push(`Ответ Meta: HTTP ${error.status}.`);
  return { detail: parts.join(" "), fix: error.hint };
}

function envValue(name: string): string {
  return (process.env[name] ?? "").trim();
}

/** Публичный URL webhook: явная переменная, затем адреса Vercel. */
export function resolveWebhookUrl(baseUrl?: string): string | null {
  const explicit = envValue("WHATSAPP_WEBHOOK_URL");
  if (explicit) return explicit;
  const base =
    baseUrl?.trim() ||
    (envValue("VERCEL_PROJECT_PRODUCTION_URL")
      ? `https://${envValue("VERCEL_PROJECT_PRODUCTION_URL")}`
      : "") ||
    (envValue("VERCEL_URL") ? `https://${envValue("VERCEL_URL")}` : "");
  if (!base) return null;
  return `${base.replace(/\/+$/, "")}/api/whatsapp/webhook`;
}

function formatDate(seconds: number): string {
  return new Date(seconds * 1000).toLocaleString("ru-RU", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

/** Тестовый номер Meta пишет только пяти проверенным получателям. */
function isMetaTestNumber(info: PhoneNumberInfo): boolean {
  return (
    info.verified_name === "Test Number" ||
    (info.display_phone_number ?? "").replace(/\D/g, "").startsWith("1555")
  );
}

function describePhoneStatus(info: PhoneNumberInfo): DiagnosticCheck {
  const parts = [
    `${info.display_phone_number ?? "номер не указан"}${info.verified_name ? `, имя «${info.verified_name}»` : ""}.`,
    `Статус: ${info.status ?? "неизвестен"}.`,
    `Платформа: ${info.platform_type ?? "не указана"}.`,
    `Подтверждение кода: ${info.code_verification_status ?? "неизвестно"}.`,
    `Качество: ${info.quality_rating ?? "нет данных"}.`,
  ];

  if (isMetaTestNumber(info)) {
    return {
      id: "phone.status",
      group: "Meta",
      title: "Номер отправителя",
      status: "fail",
      detail: `${parts.join(" ")} Это тестовый номер Meta.`,
      fix: "Тестовый номер отвечает только пяти заранее добавленным получателям (ошибка 131030). Добавьте номер пациента в Meta → WhatsApp → API Setup → To, а для пилота подключите собственный номер: npm run whatsapp:register.",
    };
  }
  if (info.platform_type && info.platform_type !== "CLOUD_API") {
    return {
      id: "phone.status",
      group: "Meta",
      title: "Номер отправителя",
      status: "fail",
      detail: parts.join(" "),
      fix: "Номер не зарегистрирован в Cloud API — отправка будет падать с кодом 133010. Запустите npm run whatsapp:register.",
    };
  }
  if (info.status && info.status !== "CONNECTED") {
    return {
      id: "phone.status",
      group: "Meta",
      title: "Номер отправителя",
      status: "warn",
      detail: parts.join(" "),
      fix: `Meta держит номер в статусе ${info.status}. Откройте WhatsApp Manager → Phone numbers и посмотрите причину.`,
    };
  }
  return {
    id: "phone.status",
    group: "Meta",
    title: "Номер отправителя",
    status: "ok",
    detail: parts.join(" "),
  };
}

async function checkWebhookReachable(url: string): Promise<DiagnosticCheck> {
  const verifyToken = envValue("WHATSAPP_VERIFY_TOKEN");
  if (!verifyToken) {
    return {
      id: "webhook.reachable",
      group: "Meta",
      title: "Доступность webhook",
      status: "skip",
      detail: `Проверка пропущена: нет WHATSAPP_VERIFY_TOKEN. Адрес: ${url}`,
      fix: "Задайте WHATSAPP_VERIFY_TOKEN и повторите проверку.",
    };
  }

  const challenge = `dentalflow-${Date.now()}`;
  const probe = new URL(url);
  probe.searchParams.set("hub.mode", "subscribe");
  probe.searchParams.set("hub.verify_token", verifyToken);
  probe.searchParams.set("hub.challenge", challenge);

  try {
    const response = await fetch(probe, {
      method: "GET",
      signal: AbortSignal.timeout(10_000),
    });
    const body = (await response.text()).trim();
    if (response.ok && body === challenge) {
      return {
        id: "webhook.reachable",
        group: "Meta",
        title: "Доступность webhook",
        status: "ok",
        detail: `${url} вернул challenge, verify token совпадает.`,
      };
    }
    if (response.status === 403) {
      return {
        id: "webhook.reachable",
        group: "Meta",
        title: "Доступность webhook",
        status: "fail",
        detail: `${url} вернул 403: verify token на сервере отличается от локального.`,
        fix: "Приведите WHATSAPP_VERIFY_TOKEN в переменных Vercel и в настройках webhook Meta к одному значению.",
      };
    }
    return {
      id: "webhook.reachable",
      group: "Meta",
      title: "Доступность webhook",
      status: "fail",
      detail: `${url} вернул ${response.status}, тело: ${body.slice(0, 120) || "пусто"}.`,
      fix: "Проверьте, что деплой живой и не закрыт Vercel Deployment Protection: Meta не умеет проходить страницу авторизации.",
    };
  } catch (cause) {
    return {
      id: "webhook.reachable",
      group: "Meta",
      title: "Доступность webhook",
      status: "fail",
      detail: `${url} недоступен: ${cause instanceof Error ? cause.message : String(cause)}`,
      fix: "Убедитесь, что приложение задеплоено и адрес webhook в Meta указывает именно на него.",
    };
  }
}

function envChecks(): DiagnosticCheck[] {
  const token = envValue("WHATSAPP_ACCESS_TOKEN");
  const phoneNumberId = envValue("WHATSAPP_PHONE_NUMBER_ID");
  const verifyToken = envValue("WHATSAPP_VERIFY_TOKEN");
  const appSecret = envValue("WHATSAPP_APP_SECRET");
  const wabaId = envValue("WHATSAPP_BUSINESS_ACCOUNT_ID");
  const appId = envValue("WHATSAPP_APP_ID");
  const isProduction = process.env.NODE_ENV === "production";

  return [
    {
      id: "env.token",
      group: "Окружение",
      title: "WHATSAPP_ACCESS_TOKEN",
      status: token ? "ok" : "fail",
      detail: token ? maskSecret(token) : "не задан",
      fix: token
        ? undefined
        : "Без токена отправка невозможна. Business Manager → Users → System users → Generate token с правами whatsapp_business_messaging и whatsapp_business_management.",
    },
    {
      id: "env.phone_number_id",
      group: "Окружение",
      title: "WHATSAPP_PHONE_NUMBER_ID",
      status: phoneNumberId ? "ok" : "fail",
      detail: phoneNumberId || "не задан",
      fix: phoneNumberId
        ? undefined
        : "Идентификатор номера отправителя: Meta → WhatsApp → API Setup, под номером.",
    },
    {
      id: "env.verify_token",
      group: "Окружение",
      title: "WHATSAPP_VERIFY_TOKEN",
      status: verifyToken ? "ok" : "fail",
      detail: verifyToken ? maskSecret(verifyToken) : "не задан",
      fix: verifyToken
        ? undefined
        : "Любая произвольная строка. Одинаковая здесь и в Meta → WhatsApp → Configuration → Verify token, иначе Meta не подключит webhook.",
    },
    {
      id: "env.app_secret",
      group: "Окружение",
      title: "WHATSAPP_APP_SECRET",
      status: appSecret ? "ok" : isProduction ? "fail" : "warn",
      detail: appSecret
        ? maskSecret(appSecret)
        : "не задан — подписи входящих запросов не проверяются",
      fix: appSecret
        ? undefined
        : "Meta → App → Settings → Basic → App secret. Без него webhook примет поддельный запрос от кого угодно.",
    },
    {
      id: "env.business_account_id",
      group: "Окружение",
      title: "WHATSAPP_BUSINESS_ACCOUNT_ID",
      status: wabaId ? "ok" : "warn",
      detail: wabaId || "не задан",
      fix: wabaId
        ? undefined
        : "Нужен для регистрации номера и проверки подписки WABA на webhook. Meta → WhatsApp → API Setup, поле WhatsApp Business Account ID.",
    },
    {
      id: "env.app_id",
      group: "Окружение",
      title: "WHATSAPP_APP_ID",
      status: appId ? "ok" : "warn",
      detail: appId || "не задан",
      fix: appId
        ? undefined
        : "Нужен для проверки, что WABA подписана именно на приложение DentalFlow. Meta → App → Settings → Basic → App ID.",
    },
    {
      id: "env.graph_version",
      group: "Окружение",
      title: "WHATSAPP_GRAPH_VERSION",
      status: "ok",
      detail: envValue("WHATSAPP_GRAPH_VERSION")
        ? graphVersion()
        : `${graphVersion()} (значение по умолчанию)`,
    },
  ];
}

/**
 * `AGENT_DEFAULT_MODE` перебивает настройку из админки. Это отдельная проверка,
 * потому что в интерфейсе её не видно: владелец включает «Автоответы», а
 * переменная окружения возвращает режим обратно в черновики.
 */
function configuredModeCheck(): DiagnosticCheck {
  const raw = envValue("AGENT_DEFAULT_MODE");
  const configured = getConfiguredAgentMode();

  if (!raw) {
    return {
      id: "agent.configured_mode",
      group: "Агент",
      title: "AGENT_DEFAULT_MODE",
      status: "ok",
      detail: "не задан — режим берётся из админки",
    };
  }
  if (!configured) {
    return {
      id: "agent.configured_mode",
      group: "Агент",
      title: "AGENT_DEFAULT_MODE",
      status: "warn",
      detail: `значение «${raw}» не распознано и игнорируется`,
      fix: "Допустимые значения: automatic, draft, paused.",
    };
  }
  if (configured === "automatic") {
    return {
      id: "agent.configured_mode",
      group: "Агент",
      title: "AGENT_DEFAULT_MODE",
      status: "ok",
      detail: "automatic — ограничения нет, решает админка",
    };
  }
  return {
    id: "agent.configured_mode",
    group: "Агент",
    title: "AGENT_DEFAULT_MODE",
    status: "fail",
    detail: `${configured} — это глобальный ограничитель: он перебивает настройку из админки, и ответы не уходят, что бы ни стояло в «Настройках агента».`,
    fix: "Уберите переменную или поставьте automatic (локально в .env.local, на деплое — Vercel → Settings → Environment Variables, затем передеплой).",
  };
}

/**
 * Переписки живут до перезапуска или нет.
 *
 * Без базы состояние лежит в памяти инстанса: деплой поднимает новый инстанс, и
 * все диалоги, записи и правки услуг исчезают. Снаружи это выглядит как «данные
 * пропали сами», поэтому проверка стоит рядом с причинами молчания номера.
 */
function storageCheck(): DiagnosticCheck {
  if (storageMode() === "postgres") {
    return {
      id: "storage.mode",
      group: "Хранилище",
      title: "База данных",
      status: "ok",
      detail: "Postgres подключён: диалоги и записи переживают деплой.",
    };
  }

  const production =
    process.env.NODE_ENV === "production" || Boolean(process.env.VERCEL);

  return {
    id: "storage.mode",
    group: "Хранилище",
    title: "База данных",
    status: production ? "fail" : "warn",
    detail: production
      ? "DATABASE_URL не задан: данные хранятся в памяти инстанса и стираются при каждом деплое."
      : "DATABASE_URL не задан — локальный запуск на хранилище в памяти.",
    fix: production
      ? "Задайте DATABASE_URL в Vercel → Settings → Environment Variables, выполните npm run db:migrate и передеплойте."
      : undefined,
  };
}

async function agentModeCheck(): Promise<DiagnosticCheck> {
  let repositoryMode: string;
  try {
    repositoryMode = (await dentalRepository.getAgentSettings(PRIMARY_CLINIC_ID)).mode;
  } catch (cause) {
    return {
      id: "agent.mode",
      group: "Агент",
      title: "Режим агента",
      status: "warn",
      detail: `Не удалось прочитать настройки: ${cause instanceof Error ? cause.message : String(cause)}`,
    };
  }

  const effective = getEffectiveWhatsAppMode(
    repositoryMode as "draft" | "automatic" | "paused",
  );
  const suffix =
    effective === repositoryMode
      ? ""
      : ` (в админке «${repositoryMode}», но AGENT_DEFAULT_MODE понижает до «${effective}»)`;

  if (effective === "automatic") {
    return {
      id: "agent.mode",
      group: "Агент",
      title: "Режим агента",
      status: "ok",
      detail: "Автоответы включены: ответ уходит пациенту сразу.",
    };
  }
  if (effective === "draft") {
    return {
      id: "agent.mode",
      group: "Агент",
      title: "Режим агента",
      status: "fail",
      detail: `Черновики${suffix}: ответ генерируется и сохраняется в диалог, но пациенту не отправляется. Даже с рабочим токеном номер будет молчать.`,
      fix: "Включите «Автоответы» в /dashboard/settings — либо отправляйте черновик вручную из карточки диалога.",
    };
  }
  return {
    id: "agent.mode",
    group: "Агент",
    title: "Режим агента",
    status: "fail",
    detail: `Агент на паузе${suffix}: входящие сохраняются, ответы не отправляются.`,
    fix: "Снимите паузу в /dashboard/settings.",
  };
}

/**
 * Шаблон напоминаний: не «задана ли переменная», а есть ли он у Meta.
 *
 * Раньше проверка смотрела только на WHATSAPP_REMINDER_TEMPLATE_NAME и при
 * пустой переменной писала «не задан, отправляться не будет». Отправка при этом
 * шла — под именем по умолчанию, — и Meta отклоняла её кодом 132001, потому что
 * такого шаблона в аккаунте не существовало. Диагностика говорила одно, прод
 * делал другое, и месяц никто не получал напоминаний.
 *
 * Поэтому здесь спрашивается ровно то имя, под которым уйдёт сообщение, и
 * спрашивается у Meta.
 */
async function reminderTemplateCheck(skipNetwork: boolean): Promise<DiagnosticCheck> {
  const name = envValue("WHATSAPP_REMINDER_TEMPLATE_NAME") || DEFAULT_REMINDER_TEMPLATE;
  const language = envValue("WHATSAPP_REMINDER_LANGUAGE") || DEFAULT_REMINDER_LANGUAGE;
  const label = `${name}, язык ${language}`;
  const base: Pick<DiagnosticCheck, "id" | "group" | "title"> = {
    id: "agent.reminder_template",
    group: "Агент",
    title: "Шаблон напоминаний",
  };
  const approve = `Создайте и утвердите шаблон «${name}» на языке ${language} в WhatsApp Manager → Message templates. Тело должно принимать три параметра по порядку: имя пациента, название клиники, дата и время.`;

  if (skipNetwork) {
    return {
      ...base,
      status: "skip",
      detail: `${label} — статус у Meta не запрашивался.`,
    };
  }

  const waba = envValue("WHATSAPP_BUSINESS_ACCOUNT_ID");
  if (!waba) {
    return {
      ...base,
      status: "warn",
      detail: `${label} — статус у Meta не проверен`,
      fix: "Задайте WHATSAPP_BUSINESS_ACCOUNT_ID, иначе отсутствие шаблона всплывёт только на живой отправке.",
    };
  }

  const result = await graphCall<{ data?: Array<{ status?: string; rejected_reason?: string }> }>({
    path: `${encodeURIComponent(waba)}/message_templates?fields=status,rejected_reason&name=${encodeURIComponent(name)}&language=${encodeURIComponent(language)}`,
  });
  if (!result.ok) {
    return {
      ...base,
      status: "warn",
      detail: `${label} — Meta не ответила: ${result.error.hint}`,
      fix: "Проверьте токен и права whatsapp_business_management: без них статус шаблона узнать нельзя.",
    };
  }

  const found = result.data.data?.[0];
  if (!found) {
    return {
      ...base,
      status: "fail",
      detail: `${label} — такого шаблона в аккаунте нет, отправка упадёт с кодом 132001`,
      fix: approve,
    };
  }
  if (found.status === "APPROVED") {
    return { ...base, status: "ok", detail: `${label} — одобрен` };
  }
  if (found.status === "PENDING") {
    return {
      ...base,
      status: "warn",
      detail: `${label} — на модерации у Meta`,
      fix: "Дождитесь решения: до одобрения напоминания отклоняются кодом 132001.",
    };
  }
  return {
    ...base,
    status: "fail",
    detail: `${label} — статус ${found.status ?? "неизвестен"}${
      found.rejected_reason && found.rejected_reason !== "NONE"
        ? `, причина: ${found.rejected_reason}`
        : ""
    }`,
    fix: approve,
  };
}

/** Тип токена: временный пользовательский умрёт снова, постоянный — нет. */
async function tokenTypeCheck(): Promise<DiagnosticCheck> {
  const result = await debugAccessToken();
  if (!result.ok) {
    return {
      id: "token.type",
      group: "Meta",
      title: "Тип токена",
      status: "warn",
      detail: metaFailure(result.error).detail,
      fix: "Тип токена проверить не удалось. Убедитесь, что это токен System User.",
    };
  }

  const data = result.data.data ?? {};
  const type = data.type ?? "неизвестен";
  const expires = typeof data.expires_at === "number" ? data.expires_at : 0;
  const never = expires === 0;
  const requiredScopes = [
    "whatsapp_business_messaging",
    "whatsapp_business_management",
  ];
  const grantedScopes = new Set(data.scopes ?? []);
  const missingScopes = requiredScopes.filter((scope) => !grantedScopes.has(scope));
  const daysLeft = never
    ? null
    : Math.floor((expires * 1000 - Date.now()) / 86_400_000);
  const detail = [
    `Тип: ${type}.`,
    never ? "Бессрочный." : `Истекает ${formatDate(expires)}.`,
    data.scopes?.length ? `Права: ${data.scopes.join(", ")}.` : "",
  ]
    .filter(Boolean)
    .join(" ");

  if (missingScopes.length > 0) {
    return {
      id: "token.type",
      group: "Meta",
      title: "Тип токена",
      status: "fail",
      detail: `${detail} Не хватает прав: ${missingScopes.join(", ")}.`,
      fix: "Перевыпустите токен System User с правами whatsapp_business_messaging и whatsapp_business_management.",
    };
  }

  if (type === "SYSTEM_USER" && never) {
    return {
      id: "token.type",
      group: "Meta",
      title: "Тип токена",
      status: "ok",
      detail,
    };
  }
  if (!never && daysLeft !== null && daysLeft <= 7) {
    return {
      id: "token.type",
      group: "Meta",
      title: "Тип токена",
      status: "fail",
      detail: `${detail} Осталось ${daysLeft <= 0 ? "меньше суток" : plural(daysLeft, "день", "дня", "дней")}.`,
      fix: "Это временный токен, он вот-вот умрёт. Выпустите постоянный: Business Manager → Users → System users → выбрать пользователя → Generate token → права whatsapp_business_messaging и whatsapp_business_management → Never expires.",
    };
  }
  return {
    id: "token.type",
    group: "Meta",
    title: "Тип токена",
    status: "warn",
    detail,
    fix: "Постоянным считается только бессрочный токен System User. Пользовательский токен придётся перевыпускать, и однажды это случится в неудобный момент.",
  };
}

export async function runWhatsAppDiagnostics(
  options: DiagnosticsOptions = {},
): Promise<DiagnosticsReport> {
  const checks: DiagnosticCheck[] = envChecks();
  const token = envValue("WHATSAPP_ACCESS_TOKEN");
  const phoneNumberId = envValue("WHATSAPP_PHONE_NUMBER_ID");
  const wabaId = envValue("WHATSAPP_BUSINESS_ACCOUNT_ID");
  const appId = envValue("WHATSAPP_APP_ID");

  if (options.skipNetwork) {
    checks.push({
      id: "meta.network",
      group: "Meta",
      title: "Запросы к Meta",
      status: "skip",
      detail: "Сетевые проверки отключены флагом.",
    });
  } else if (!token) {
    checks.push({
      id: "token.valid",
      group: "Meta",
      title: "Токен Meta",
      status: "skip",
      detail: "Проверка пропущена: нет WHATSAPP_ACCESS_TOKEN.",
    });
  } else {
    const identity = await checkAccessToken();
    if (identity.ok) {
      const name = identity.data.name ? ` («${identity.data.name}»)` : "";
      checks.push({
        id: "token.valid",
        group: "Meta",
        title: "Токен Meta",
        status: "ok",
        detail: `Graph API отвечает: id ${identity.data.id ?? "неизвестен"}${name}.`,
      });
      checks.push(await tokenTypeCheck());

      if (phoneNumberId) {
        const phone = await getPhoneNumberInfo(phoneNumberId);
        checks.push(
          phone.ok
            ? describePhoneStatus(phone.data)
            : {
                id: "phone.status",
                group: "Meta",
                title: "Номер отправителя",
                status: "fail",
                ...metaFailure(phone.error),
              },
        );
      }

      if (wabaId) {
        const subscribed = await getSubscribedApps(wabaId);
        if (subscribed.ok) {
          const apps = (subscribed.data.data ?? []).map((item) => ({
            id: item.whatsapp_business_api_data?.id,
            name: item.whatsapp_business_api_data?.name,
          }));
          const expected = appId
            ? apps.find((item) => item.id === appId)
            : undefined;
          const appLabels = apps.map((item) => item.name ?? item.id).filter(Boolean);
          const subscribedToExpectedApp = appId ? Boolean(expected) : apps.length > 0;
          checks.push({
            id: "waba.subscription",
            group: "Meta",
            title: "Подписка WABA на webhook",
            status: subscribedToExpectedApp ? (appId ? "ok" : "warn") : "fail",
            detail:
              apps.length === 0
                ? "Ни одно приложение не подписано: входящие сообщения не дойдут до webhook."
                : appId && !expected
                  ? `Приложение DentalFlow (${appId}) не найдено. Подписаны: ${appLabels.join(", ")}.`
                  : `Подписано нужное приложение: ${expected?.name ?? expected?.id ?? appLabels.join(", ")}.`,
            fix:
              subscribedToExpectedApp && appId
                ? undefined
                : appId
                  ? "Подпишите приложение DentalFlow: Meta → WhatsApp → Configuration → Subscribe, либо последний шаг npm run whatsapp:register."
                  : "Задайте WHATSAPP_APP_ID, чтобы проверить конкретное приложение, а не только наличие любой подписки.",
          });
        } else {
          checks.push({
            id: "waba.subscription",
            group: "Meta",
            title: "Подписка WABA на webhook",
            status: "fail",
            ...metaFailure(subscribed.error),
          });
        }
      }
    } else {
      checks.push({
        id: "token.valid",
        group: "Meta",
        title: "Токен Meta",
        status: "fail",
        ...metaFailure(identity.error),
      });
    }
  }

  if (!options.skipNetwork) {
    const webhookUrl = resolveWebhookUrl(options.baseUrl);
    checks.push(
      webhookUrl
        ? await checkWebhookReachable(webhookUrl)
        : {
            id: "webhook.reachable",
            group: "Meta",
            title: "Доступность webhook",
            status: "skip",
            detail: "Публичный адрес неизвестен.",
            fix: "Задайте WHATSAPP_WEBHOOK_URL (полный адрес /api/whatsapp/webhook) или запустите проверку с --url https://ваш-домен.",
          },
    );
  }

  checks.push(storageCheck(), configuredModeCheck(), await agentModeCheck(), await reminderTemplateCheck(Boolean(options.skipNetwork)));

  const failures = checks.filter((check) => check.status === "fail");
  const warnings = checks.filter((check) => check.status === "warn");
  const nextSteps = [...failures, ...warnings]
    .filter((check) => Boolean(check.fix))
    .map((check) => `${check.title}: ${check.fix}`);

  const notes = [
    "Тестовый номер Meta отвечает только пяти заранее добавленным получателям: Meta → WhatsApp → API Setup → To. Иначе отправка падает с кодом 131030.",
    "Свободный текст разрешён только 24 часа после сообщения пациента (код 131047). Позже — только утверждённый шаблон.",
  ];

  const summary =
    failures.length > 0
      ? `Отправка не работает: ${plural(failures.length, "блокирующая проблема", "блокирующие проблемы", "блокирующих проблем")}.`
      : warnings.length > 0
        ? `Отправка настроена, есть ${plural(warnings.length, "предупреждение", "предупреждения", "предупреждений")}.`
        : "Всё настроено: токен постоянный, номер зарегистрирован, автоответы включены.";

  return {
    ok: failures.length === 0,
    generatedAt: new Date().toISOString(),
    summary,
    checks,
    nextSteps,
    notes,
  };
}
