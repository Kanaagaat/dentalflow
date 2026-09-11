/**
 * One command that answers "why does WhatsApp stay silent".
 *
 * The pilot broke twice for reasons no log showed: an expired Meta token that
 * surfaced as a bare 401, and an agent left in draft mode, where the reply is
 * generated and then dropped. Both are cheap to check and expensive to guess,
 * so every check here ends with a Russian sentence naming the exact fix.
 */

import { dentalRepository } from "@/lib/data/repository";
import { DEMO_CLINIC_ID } from "@/lib/data/seed";
import {
  checkAccessToken,
  getPhoneNumberInfo,
  getSubscribedApps,
  graphVersion,
  type MetaError,
  type PhoneNumberInfo,
} from "@/lib/whatsapp/meta";

export type CheckStatus = "ok" | "warn" | "fail" | "skip";

export type CheckGroup = "Окружение" | "Meta" | "Агент";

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
  /**
   * Публичный адрес приложения. Нужен, чтобы проверить, отвечает ли webhook
   * снаружи; без него проверка пропускается, а не выдумывает результат.
   */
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
  if (value.length <= 8) return `${"*".repeat(value.length)} (${size})`;
  return `${value.slice(0, 4)}…${value.slice(-4)} (${size})`;
}

/**
 * `detail` — что ответил Meta, `fix` — что делать. Раньше обе строки несли
 * подсказку целиком, и отчёт повторял сам себя.
 */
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

function describePhoneStatus(info: PhoneNumberInfo): DiagnosticCheck {
  const number = info.display_phone_number ?? "номер не указан";
  const name = info.verified_name ? `, имя «${info.verified_name}»` : "";
  const platform = info.platform_type ?? "не указан";
  const parts = [
    `${number}${name}.`,
    `Статус: ${info.status ?? "неизвестен"}.`,
    `Платформа: ${platform}.`,
    `Подтверждение кода: ${info.code_verification_status ?? "неизвестно"}.`,
    `Качество: ${info.quality_rating ?? "нет данных"}.`,
  ];

  if (platform !== "CLOUD_API") {
    return {
      id: "phone.status",
      group: "Meta",
      title: "Номер отправителя",
      status: "fail",
      detail: parts.join(" "),
      fix: "Номер не зарегистрирован в Cloud API — отправка будет падать с кодом 133010. Запустите npm run whatsapp:register.",
    };
  }
  if (info.code_verification_status && info.code_verification_status !== "VERIFIED") {
    return {
      id: "phone.status",
      group: "Meta",
      title: "Номер отправителя",
      status: "warn",
      detail: parts.join(" "),
      fix: "Номер не прошёл подтверждение кодом. Запустите npm run whatsapp:register и введите код из SMS.",
    };
  }
  if (info.status && info.status !== "CONNECTED") {
    return {
      id: "phone.status",
      group: "Meta",
      title: "Номер отправителя",
      status: "warn",
      detail: parts.join(" "),
      fix: `Meta держит номер в статусе ${info.status}. Откройте WhatsApp Manager → Phone numbers и посмотрите причину: чаще всего это ограничение качества или незавершённая верификация бизнеса.`,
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
        fix: "Приведите WHATSAPP_VERIFY_TOKEN в окружении деплоя и в настройках webhook Meta к одному значению.",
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
        : "Без токена отправка невозможна. WhatsApp Business Manager → Users → System users → Generate token с правами whatsapp_business_messaging и whatsapp_business_management.",
    },
    {
      id: "env.phone_number_id",
      group: "Окружение",
      title: "WHATSAPP_PHONE_NUMBER_ID",
      status: phoneNumberId ? "ok" : "fail",
      detail: phoneNumberId || "не задан",
      fix: phoneNumberId
        ? undefined
        : "Идентификатор номера отправителя. Его показывает npm run whatsapp:register или WhatsApp Manager → Phone numbers.",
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
        : isProduction
          ? "не задан — подписи входящих запросов не проверяются"
          : "не задан; в разработке подпись не проверяется, в production это дыра",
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
        : "Нужен для регистрации номера и проверки подписки WABA на webhook. WhatsApp Manager → Settings → идентификатор аккаунта (WABA ID).",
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

function agentModeCheck(): DiagnosticCheck {
  let mode: string;
  try {
    mode = dentalRepository.getAgentSettings(DEMO_CLINIC_ID).mode;
  } catch (cause) {
    return {
      id: "agent.mode",
      group: "Агент",
      title: "Режим агента",
      status: "warn",
      detail: `Не удалось прочитать настройки: ${cause instanceof Error ? cause.message : String(cause)}`,
    };
  }

  if (mode === "automatic") {
    return {
      id: "agent.mode",
      group: "Агент",
      title: "Режим агента",
      status: "ok",
      detail: "Автоответы включены: ответ уходит пациенту сразу.",
    };
  }
  if (mode === "draft") {
    return {
      id: "agent.mode",
      group: "Агент",
      title: "Режим агента",
      status: "fail",
      detail:
        "Черновики: ответ генерируется и сохраняется в диалог, но пациенту не отправляется. Даже с рабочим токеном номер будет молчать.",
      fix: "Включите «Автоответы» в /dashboard/settings — либо отправляйте черновик вручную из карточки диалога.",
    };
  }
  return {
    id: "agent.mode",
    group: "Агент",
    title: "Режим агента",
    status: "fail",
    detail: "Агент на паузе: входящие сохраняются, ответы не отправляются.",
    fix: "Снимите паузу в /dashboard/settings.",
  };
}

function reminderTemplateCheck(): DiagnosticCheck {
  const name = envValue("WHATSAPP_REMINDER_TEMPLATE_NAME");
  return {
    id: "agent.reminder_template",
    group: "Агент",
    title: "Шаблон напоминаний",
    status: name ? "ok" : "warn",
    detail: name
      ? `${name}, язык ${envValue("WHATSAPP_REMINDER_LANGUAGE") || "ru"}`
      : "не задан — напоминания за 1–2 часа отправляться не будут",
    fix: name
      ? undefined
      : "Утвердите шаблон в WhatsApp Manager → Message templates и положите его имя в WHATSAPP_REMINDER_TEMPLATE_NAME.",
  };
}

export async function runWhatsAppDiagnostics(
  options: DiagnosticsOptions = {},
): Promise<DiagnosticsReport> {
  const checks: DiagnosticCheck[] = envChecks();
  const token = envValue("WHATSAPP_ACCESS_TOKEN");
  const phoneNumberId = envValue("WHATSAPP_PHONE_NUMBER_ID");
  const wabaId = envValue("WHATSAPP_BUSINESS_ACCOUNT_ID");
  const notes: string[] = [];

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
    } else {
      checks.push({
        id: "token.valid",
        group: "Meta",
        title: "Токен Meta",
        status: "fail",
        ...metaFailure(identity.error),
      });
    }

    if (identity.ok) {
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
          const apps = (subscribed.data.data ?? [])
            .map((item) => item.whatsapp_business_api_data?.name)
            .filter((value): value is string => Boolean(value));
          checks.push({
            id: "waba.subscription",
            group: "Meta",
            title: "Подписка WABA на webhook",
            status: apps.length > 0 ? "ok" : "fail",
            detail:
              apps.length > 0
                ? `Подписанные приложения: ${apps.join(", ")}.`
                : "Ни одно приложение не подписано: входящие сообщения не дойдут до webhook.",
            fix:
              apps.length > 0
                ? undefined
                : "Выполните подписку: npm run whatsapp:register (последний шаг) или Meta → WhatsApp → Configuration → Subscribe.",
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

  checks.push(agentModeCheck(), reminderTemplateCheck());

  const failures = checks.filter((check) => check.status === "fail");
  const warnings = checks.filter((check) => check.status === "warn");
  const nextSteps = [...failures, ...warnings]
    .filter((check) => Boolean(check.fix))
    .map((check) => `${check.title}: ${check.fix}`);

  notes.push(
    "Тестовый номер Meta отвечает только пяти заранее добавленным получателям: WhatsApp Manager → Phone numbers → тестовый номер → To. Иначе отправка падает с кодом 131030.",
    "Свободный текст разрешён только 24 часа после сообщения пациента (код 131047). Позже — только утверждённый шаблон.",
  );

  const summary =
    failures.length > 0
      ? `Отправка не работает: ${plural(failures.length, "блокирующая проблема", "блокирующие проблемы", "блокирующих проблем")}.`
      : warnings.length > 0
        ? `Отправка настроена, есть ${plural(warnings.length, "предупреждение", "предупреждения", "предупреждений")}.`
        : "Всё настроено: токен принят, номер зарегистрирован, автоответы включены.";

  return {
    ok: failures.length === 0,
    generatedAt: new Date().toISOString(),
    summary,
    checks,
    nextSteps,
    notes,
  };
}
