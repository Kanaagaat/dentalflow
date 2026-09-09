import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { dentalRepository } from "@/lib/data/repository";
import { PRIMARY_CLINIC_ID } from "@/lib/data/clinic";
import { describeMetaError } from "@/lib/whatsapp/meta";
import { GET as healthRoute } from "@/app/api/whatsapp/health/route";
import { installDemoClinic } from "./fixtures";
import {
  resolveWebhookUrl,
  runWhatsAppDiagnostics,
  type DiagnosticCheck,
  type DiagnosticsReport,
} from "@/lib/whatsapp/diagnostics";

const MANAGED_ENV = [
  "AGENT_DEFAULT_MODE",
  "WHATSAPP_ACCESS_TOKEN",
  "WHATSAPP_PHONE_NUMBER_ID",
  "WHATSAPP_VERIFY_TOKEN",
  "WHATSAPP_APP_SECRET",
  "WHATSAPP_BUSINESS_ACCOUNT_ID",
  "WHATSAPP_APP_ID",
  "WHATSAPP_GRAPH_VERSION",
  "WHATSAPP_WEBHOOK_URL",
  "WHATSAPP_REMINDER_TEMPLATE_NAME",
  "VERCEL_URL",
  "VERCEL_PROJECT_PRODUCTION_URL",
  "CRON_SECRET",
];

const ORIGINAL = new Map(MANAGED_ENV.map((name) => [name, process.env[name]]));

beforeEach(() => {
  installDemoClinic();
  for (const name of MANAGED_ENV) delete process.env[name];
});

process.on("exit", () => {
  for (const [name, value] of ORIGINAL) {
    if (value !== undefined) process.env[name] = value;
  }
});

function check(report: DiagnosticsReport, id: string): DiagnosticCheck {
  const found = report.checks.find((item) => item.id === id);
  assert.ok(found, `нет проверки ${id}`);
  return found;
}

test("без переменных окружения доктор называет блокирующие причины", async () => {
  const report = await runWhatsAppDiagnostics({ skipNetwork: true });

  assert.equal(report.ok, false);
  assert.equal(check(report, "env.token").status, "fail");
  assert.equal(check(report, "env.phone_number_id").status, "fail");
  assert.equal(check(report, "env.verify_token").status, "fail");
  assert.equal(check(report, "meta.network").status, "skip");
  assert.ok(report.nextSteps.some((step) => step.includes("System users")));
});

test("режим черновиков — блокирующая проблема с подсказкой про автоответы", async () => {
  const report = await runWhatsAppDiagnostics({ skipNetwork: true });
  const mode = check(report, "agent.mode");

  assert.equal(mode.status, "fail");
  assert.match(mode.detail, /Черновики/);
  assert.match(mode.fix ?? "", /Автоответы/);
});

test("в режиме автоответов агент перестаёт быть причиной молчания", async () => {
  await dentalRepository.updateAgentSettings(PRIMARY_CLINIC_ID, { mode: "automatic" });
  const report = await runWhatsAppDiagnostics({ skipNetwork: true });

  assert.equal(check(report, "agent.mode").status, "ok");
  assert.equal(check(report, "agent.configured_mode").status, "ok");
});

test("AGENT_DEFAULT_MODE=draft виден как глобальный ограничитель", async () => {
  process.env.AGENT_DEFAULT_MODE = "draft";
  await dentalRepository.updateAgentSettings(PRIMARY_CLINIC_ID, { mode: "automatic" });

  const report = await runWhatsAppDiagnostics({ skipNetwork: true });
  const configured = check(report, "agent.configured_mode");
  const mode = check(report, "agent.mode");

  assert.equal(configured.status, "fail");
  assert.match(configured.detail, /перебивает настройку из админки/);
  assert.match(configured.fix ?? "", /Environment Variables/);
  // И сам режим показывает расхождение с админкой, а не только «черновики».
  assert.equal(mode.status, "fail");
  assert.match(mode.detail, /в админке «automatic»/);
});

test("нераспознанное значение AGENT_DEFAULT_MODE не выдаётся за рабочее", async () => {
  process.env.AGENT_DEFAULT_MODE = "auto";
  const report = await runWhatsAppDiagnostics({ skipNetwork: true });

  assert.equal(check(report, "agent.configured_mode").status, "warn");
  assert.match(check(report, "agent.configured_mode").detail, /не распознано/);
});

test("пауза агента тоже блокирует отправку", async () => {
  await dentalRepository.updateAgentSettings(PRIMARY_CLINIC_ID, { mode: "paused" });
  const report = await runWhatsAppDiagnostics({ skipNetwork: true });

  assert.equal(check(report, "agent.mode").status, "fail");
  assert.match(check(report, "agent.mode").detail, /паузе/);
});

test("заполненное окружение снимает предупреждения окружения", async () => {
  process.env.WHATSAPP_ACCESS_TOKEN = "EAAG" + "x".repeat(180);
  process.env.WHATSAPP_PHONE_NUMBER_ID = "123456789012345";
  process.env.WHATSAPP_VERIFY_TOKEN = "dentalflow-verify";
  process.env.WHATSAPP_APP_SECRET = "0123456789abcdef";
  process.env.WHATSAPP_BUSINESS_ACCOUNT_ID = "987654321098765";
  process.env.WHATSAPP_APP_ID = "112233445566778";
  process.env.WHATSAPP_REMINDER_TEMPLATE_NAME = "appointment_reminder_ru";
  await dentalRepository.updateAgentSettings(PRIMARY_CLINIC_ID, { mode: "automatic" });

  const report = await runWhatsAppDiagnostics({ skipNetwork: true });

  assert.equal(report.ok, true);
  // Тесты идут без DATABASE_URL, поэтому хранилище в памяти — и доктор обязан
  // об этом сказать. Остальных предупреждений быть не должно.
  assert.deepEqual(
    report.checks.filter((item) => item.status === "warn").map((item) => item.id),
    ["storage.mode"],
  );
  const token = check(report, "env.token").detail;
  assert.ok(!token.includes("x".repeat(180)));
  assert.match(token, /184 символа/);
});

test("версия Graph API по умолчанию не пустая", async () => {
  const report = await runWhatsAppDiagnostics({ skipNetwork: true });
  assert.match(
    check(report, "env.graph_version").detail,
    /^v\d+\.\d+ \(значение по умолчанию\)$/,
  );
});

test("адрес webhook: явная переменная важнее адреса деплоя", () => {
  process.env.VERCEL_URL = "dentalflow-preview.vercel.app";
  assert.equal(
    resolveWebhookUrl(),
    "https://dentalflow-preview.vercel.app/api/whatsapp/webhook",
  );

  process.env.WHATSAPP_WEBHOOK_URL = "https://clinic.kz/api/whatsapp/webhook";
  assert.equal(resolveWebhookUrl(), "https://clinic.kz/api/whatsapp/webhook");
});

test("адрес webhook берётся из переданного базового адреса", () => {
  assert.equal(
    resolveWebhookUrl("https://clinic.kz/"),
    "https://clinic.kz/api/whatsapp/webhook",
  );
  assert.equal(resolveWebhookUrl(), null);
});

test("ошибки Meta переводятся в конкретное действие", () => {
  assert.match(describeMetaError(401, 190, 463), /истёк.*System User/s);
  assert.match(describeMetaError(401, 190, null), /60 дней/);
  assert.match(describeMetaError(400, 131030, null), /пяти проверенным номерам/);
  assert.match(describeMetaError(400, 131047, null), /24 часа/);
  assert.match(describeMetaError(400, 133010, null), /whatsapp:register/);
  assert.match(describeMetaError(400, 133005, null), /PIN/);
});

test("бессрочный System User token без WhatsApp-прав не считается рабочим", async () => {
  process.env.WHATSAPP_ACCESS_TOKEN = "system-user-token";
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.includes("debug_token")) {
      return Response.json({
        data: {
          type: "SYSTEM_USER",
          expires_at: 0,
          is_valid: true,
          scopes: ["whatsapp_business_messaging"],
        },
      });
    }
    return Response.json({ id: "system-user-id", name: "DentalFlow" });
  };

  try {
    const report = await runWhatsAppDiagnostics();
    const tokenType = check(report, "token.type");
    assert.equal(tokenType.status, "fail");
    assert.match(tokenType.detail, /whatsapp_business_management/);
    assert.match(tokenType.fix ?? "", /whatsapp_business_messaging/);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("production health принимает секрет только в Authorization header", async () => {
  process.env.CRON_SECRET = "health-secret-for-test";

  const querySecret = await healthRoute(
    new Request(
      "https://clinic.example/api/whatsapp/health?network=off&secret=health-secret-for-test",
    ),
  );
  assert.equal(querySecret.status, 401);

  const authorized = await healthRoute(
    new Request("https://clinic.example/api/whatsapp/health?network=off", {
      headers: { authorization: "Bearer health-secret-for-test" },
    }),
  );
  assert.notEqual(authorized.status, 401);
  const payload = (await authorized.json()) as { checks?: unknown[]; error?: string };
  assert.ok(Array.isArray(payload.checks));
  assert.equal(payload.error, undefined);
});

test("пустая переменная шаблона не выдаётся за отсутствие отправки", async () => {
  // Рассылка при пустой переменной берёт имя по умолчанию и всё равно шлёт.
  // Доктор раньше писал «не задан — отправляться не будет», и настоящая причина
  // (шаблона нет у Meta, код 132001) оставалась невидимой.
  delete process.env.WHATSAPP_REMINDER_TEMPLATE_NAME;
  const report = await runWhatsAppDiagnostics({ skipNetwork: true });
  const template = check(report, "agent.reminder_template");

  assert.match(template.detail, /appointment_reminder_ru/);
  assert.match(template.detail, /язык ru/);
  assert.ok(!/не задан/.test(template.detail));
});
