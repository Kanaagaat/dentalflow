import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import {
  getEffectiveWhatsAppMode,
  getWhatsAppRuntimeStatus,
  isRetryableWhatsAppFailure,
  requestVerificationCode,
  sendWhatsAppText,
  shouldDeliverWhatsAppReply,
} from "@/lib/whatsapp/meta";
import { getConfiguredAgentMode } from "@/lib/agent/agent-mode";
import { runWhatsAppSingleFlight } from "@/lib/whatsapp/single-flight";

const ORIGINAL_ENV = {
  mode: process.env.AGENT_DEFAULT_MODE,
  accessToken: process.env.WHATSAPP_ACCESS_TOKEN,
  appSecret: process.env.WHATSAPP_APP_SECRET,
  graphVersion: process.env.WHATSAPP_GRAPH_VERSION,
  phoneNumberId: process.env.WHATSAPP_PHONE_NUMBER_ID,
  verifyToken: process.env.WHATSAPP_VERIFY_TOKEN,
};
const ORIGINAL_FETCH = globalThis.fetch;

function restore(name: string, value: string | undefined): void {
  if (value === undefined) delete process.env[name];
  else process.env[name] = value;
}

afterEach(() => {
  restore("AGENT_DEFAULT_MODE", ORIGINAL_ENV.mode);
  restore("WHATSAPP_ACCESS_TOKEN", ORIGINAL_ENV.accessToken);
  restore("WHATSAPP_APP_SECRET", ORIGINAL_ENV.appSecret);
  restore("WHATSAPP_GRAPH_VERSION", ORIGINAL_ENV.graphVersion);
  restore("WHATSAPP_PHONE_NUMBER_ID", ORIGINAL_ENV.phoneNumberId);
  restore("WHATSAPP_VERIFY_TOKEN", ORIGINAL_ENV.verifyToken);
  globalThis.fetch = ORIGINAL_FETCH;
  globalThis.dentalFlowWhatsAppFlights = undefined;
});

test("configured mode parser accepts supported environment values", () => {
  process.env.AGENT_DEFAULT_MODE = "automatic";
  assert.equal(getConfiguredAgentMode(), "automatic");

  process.env.AGENT_DEFAULT_MODE = " PAUSED ";
  assert.equal(getConfiguredAgentMode(), "paused");
});

test("configured mode parser rejects absent or invalid values", () => {
  delete process.env.AGENT_DEFAULT_MODE;
  assert.equal(getConfiguredAgentMode(), null);

  process.env.AGENT_DEFAULT_MODE = "unknown";
  assert.equal(getConfiguredAgentMode(), null);
});

test("runtime status reports readiness without exposing credential values", () => {
  process.env.AGENT_DEFAULT_MODE = "automatic";
  process.env.WHATSAPP_ACCESS_TOKEN = "test-access";
  process.env.WHATSAPP_APP_SECRET = "test-secret";
  process.env.WHATSAPP_GRAPH_VERSION = "v23.0";
  process.env.WHATSAPP_PHONE_NUMBER_ID = "123";
  process.env.WHATSAPP_VERIFY_TOKEN = "test-verify";

  assert.deepEqual(getWhatsAppRuntimeStatus("draft"), {
    configured: true,
    mode: "draft",
    credentials: {
      accessToken: true,
      appSecret: true,
      graphVersion: true,
      phoneNumberId: true,
      verifyToken: true,
    },
  });
});

test("environment draft and paused modes are global safety caps", () => {
  process.env.AGENT_DEFAULT_MODE = "automatic";
  assert.equal(getEffectiveWhatsAppMode("paused"), "paused");
  assert.equal(getEffectiveWhatsAppMode("draft"), "draft");

  process.env.AGENT_DEFAULT_MODE = "draft";
  assert.equal(getEffectiveWhatsAppMode("automatic"), "draft");

  process.env.AGENT_DEFAULT_MODE = "paused";
  assert.equal(getEffectiveWhatsAppMode("automatic"), "paused");
});

test("only automatic mode delivers a non-duplicate webhook reply", () => {
  assert.equal(shouldDeliverWhatsAppReply("automatic"), true);
  assert.equal(shouldDeliverWhatsAppReply("automatic", true), false);
  assert.equal(shouldDeliverWhatsAppReply("draft"), false);
  assert.equal(shouldDeliverWhatsAppReply("paused"), false);
});

test("network failures and timeouts are converted to safe delivery results", async () => {
  process.env.WHATSAPP_ACCESS_TOKEN = "test-access";
  process.env.WHATSAPP_GRAPH_VERSION = "v23.0";

  globalThis.fetch = async () => {
    throw new Error("socket included a sensitive provider message");
  };
  const networkFailure = await sendWhatsAppText("77000000000", "Тест", "123");
  assert.deepEqual(networkFailure, {
    sent: false,
    reason: "WhatsApp API network error",
    hint: "Не удалось связаться с Graph API: сеть недоступна или истёк таймаут. Повторите отправку.",
    status: null,
    metaCode: null,
    metaSubcode: null,
  });
  // Подсказка выводится из кода, а не из текста ошибки провайдера.
  assert.ok(!JSON.stringify(networkFailure).includes("sensitive provider message"));

  globalThis.fetch = async () => {
    throw new DOMException("request timed out", "TimeoutError");
  };
  assert.deepEqual(await sendWhatsAppText("77000000000", "Тест", "123"), {
    sent: false,
    reason: "WhatsApp API timeout",
    hint: "Не удалось связаться с Graph API: сеть недоступна или истёк таймаут. Повторите отправку.",
    status: null,
    metaCode: null,
    metaSubcode: null,
  });
});

test("failed Meta delivery returns safe diagnostic codes without response text", async () => {
  process.env.WHATSAPP_ACCESS_TOKEN = "test-access";
  process.env.WHATSAPP_GRAPH_VERSION = "v23.0";
  globalThis.fetch = async () =>
    new Response(
      JSON.stringify({
        error: {
          code: 131030,
          error_subcode: 2494010,
          message: "Sensitive provider detail that must not be returned",
        },
      }),
      { status: 400, headers: { "content-type": "application/json" } },
    );

  const failure = await sendWhatsAppText("77000000000", "Тест", "123");
  assert.deepEqual(failure, {
    sent: false,
    reason: "WhatsApp API returned 400",
    hint: "Номер получателя не в списке разрешённых. У тестового номера Meta можно писать только пяти проверенным номерам: добавьте получателя в Meta → WhatsApp → API Setup → To.",
    status: 400,
    metaCode: 131030,
    metaSubcode: 2494010,
  });
  // Текст ответа Meta по-прежнему не возвращается наружу.
  assert.ok(!JSON.stringify(failure).includes("Sensitive provider detail"));
});

test("only transient WhatsApp failures are retryable", () => {
  assert.equal(isRetryableWhatsAppFailure({ sent: true }), false);
  assert.equal(
    isRetryableWhatsAppFailure({ sent: false, reason: "network", status: null }),
    true,
  );
  assert.equal(
    isRetryableWhatsAppFailure({ sent: false, reason: "rate limit", status: 429 }),
    true,
  );
  assert.equal(
    isRetryableWhatsAppFailure({
      sent: false,
      reason: "Meta rate limit",
      status: 400,
      metaCode: 130429,
    }),
    true,
  );
  assert.equal(
    isRetryableWhatsAppFailure({ sent: false, reason: "expired token", status: 401 }),
    false,
  );
  assert.equal(
    isRetryableWhatsAppFailure({ sent: false, reason: "provider", status: 503 }),
    true,
  );
  assert.equal(
    isRetryableWhatsAppFailure({ sent: false, reason: "bad request", status: 400 }),
    false,
  );
});

test("concurrent webhook retries share one in-process task", async () => {
  let executions = 0;
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const task = async () => {
    executions += 1;
    await gate;
    return "reply";
  };

  const first = runWhatsAppSingleFlight("clinic:wamid", task);
  const second = runWhatsAppSingleFlight("clinic:wamid", task);
  release();

  assert.deepEqual(await first, { value: "reply", shared: false });
  assert.deepEqual(await second, { value: "reply", shared: true });
  assert.equal(executions, 1);
});

test("пустая WHATSAPP_GRAPH_VERSION больше не выключает отправку молча", async () => {
  process.env.WHATSAPP_ACCESS_TOKEN = "test-access";
  delete process.env.WHATSAPP_GRAPH_VERSION;
  let requested = "";
  globalThis.fetch = async (input: RequestInfo | URL) => {
    requested = String(input);
    return new Response("{}", { status: 200 });
  };

  assert.deepEqual(await sendWhatsAppText("77000000000", "Тест", "123"), { sent: true });
  assert.match(requested, /graph\.facebook\.com\/v\d+\.\d+\/123\/messages/);
});

test("запрос кода регистрации передаёт Meta locale, а не language", async () => {
  process.env.WHATSAPP_ACCESS_TOKEN = "test-access";
  process.env.WHATSAPP_GRAPH_VERSION = "v23.0";
  let requestBody: unknown;
  globalThis.fetch = async (_input: RequestInfo | URL, init?: RequestInit) => {
    requestBody = JSON.parse(String(init?.body));
    return Response.json({ success: true });
  };

  const result = await requestVerificationCode({
    phoneNumberId: "123",
    method: "SMS",
    locale: "ru_RU",
  });

  assert.deepEqual(result, { ok: true, data: { success: true } });
  assert.deepEqual(requestBody, { code_method: "SMS", locale: "ru_RU" });
});

test("без токена и номера причина отказа названа по-русски", async () => {
  delete process.env.WHATSAPP_ACCESS_TOKEN;
  const result = await sendWhatsAppText("77000000000", "Тест", "123");
  assert.equal(result.sent, false);
  assert.match(
    result.sent ? "" : result.reason,
    /WHATSAPP_ACCESS_TOKEN/,
  );
  assert.equal(isRetryableWhatsAppFailure(result), false);
});
