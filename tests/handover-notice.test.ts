import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import type { NextRequest } from "next/server";
import { POST as takeRoute } from "@/app/api/dashboard/conversations/[id]/take/route";
import { POST as releaseRoute } from "@/app/api/dashboard/conversations/[id]/release/route";
import { POST as replyRoute } from "@/app/api/dashboard/conversations/[id]/reply/route";
import { GET as releaseHandoffsRoute } from "@/app/api/agent/release-handoffs/route";
import { HANDOVER_NOTICE } from "@/lib/agent/handover";
import {
  isNoMoreQuestionsAfterHandover,
  processPatientMessage,
} from "@/lib/agent/process-message";
import { dentalRepository } from "@/lib/data/repository";
import { PRIMARY_CLINIC_ID } from "@/lib/data/clinic";
import { installDemoClinic, signedInCookie } from "./fixtures";

/**
 * Сообщение пациенту о переходе диалога.
 *
 * Кнопки «Взять» и «Вернуть агенту» меняли только статус в админке: пациент не
 * знал, что дальше пишет человек, а после возврата — что снова отвечает
 * ассистент.
 */

const PHONE = "77009998877";
const CONVERSATION_ID = `wa_${PHONE}`;

const ENV_KEYS = [
  "WHATSAPP_PHONE_NUMBER_ID",
  "WHATSAPP_ACCESS_TOKEN",
  "AGENT_DEFAULT_MODE",
  "CRON_SECRET",
  "OPENAI_API_KEY",
  "AI_GATEWAY_API_KEY",
  "VERCEL_OIDC_TOKEN",
] as const;
const originalEnv = Object.fromEntries(ENV_KEYS.map((key) => [key, process.env[key]]));
const originalFetch = globalThis.fetch;

let sent: string[] = [];

beforeEach(async () => {
  installDemoClinic();
  for (const key of ENV_KEYS) delete process.env[key];
  process.env.WHATSAPP_PHONE_NUMBER_ID = "phone-handover-test";
  process.env.WHATSAPP_ACCESS_TOKEN = "test-token";
  await dentalRepository.updateAgentSettings(PRIMARY_CLINIC_ID, {
    mode: "automatic",
    language: "ru_kk",
  });

  sent = [];
  globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body ?? "{}")) as { text?: { body?: string } };
    sent.push(body.text?.body ?? "");
    return new Response(JSON.stringify({ messages: [{ id: `wamid.out.${sent.length}` }] }), {
      status: 200,
    });
  }) as typeof fetch;

  await dentalRepository.ensureConversation(PRIMARY_CLINIC_ID, CONVERSATION_ID, "Пациент", PHONE);
});

afterEach(() => {
  globalThis.fetch = originalFetch;
  for (const key of ENV_KEYS) {
    if (originalEnv[key] === undefined) delete process.env[key];
    else process.env[key] = originalEnv[key];
  }
});

async function patientWrites(body: string) {
  await dentalRepository.addMessage(PRIMARY_CLINIC_ID, CONVERSATION_ID, { role: "patient", body });
}

async function switchConversation(action: "take" | "release", id = CONVERSATION_ID) {
  const route = action === "take" ? takeRoute : releaseRoute;
  const response = await route(
    new Request(`http://localhost/api/dashboard/conversations/${id}/${action}`, {
      method: "POST",
      headers: { cookie: await signedInCookie() },
    }),
    { params: Promise.resolve({ id }) },
  );
  assert.equal(response.status, 200);
  return (await response.json()) as {
    status: string;
    messages: Array<{ sender: string; text: string; delivery?: { status: string } | null }>;
  };
}

test("«Взять» сообщает пациенту, что подключился администратор", async () => {
  await patientWrites("Здравствуйте, хочу записаться на чистку");

  const shown = await switchConversation("take");

  assert.deepEqual(sent, [HANDOVER_NOTICE.staff.ru]);
  assert.equal(shown.status, "human_active");
  // Сообщение есть уже в ответе кнопки: администратор видит его сразу, а
  // отправка в Meta идёт после ответа и не держит кнопку.
  const notice = shown.messages.at(-1);
  assert.equal(notice?.sender, "staff");
  assert.equal(notice?.text, HANDOVER_NOTICE.staff.ru);

  const stored = await dentalRepository.getConversation(PRIMARY_CLINIC_ID, CONVERSATION_ID);
  const delivered = stored?.messages.at(-1);
  assert.equal(delivered?.body, HANDOVER_NOTICE.staff.ru);
  assert.equal(delivered?.deliveryStatus, "sent", "статус доставки виден в переписке");
});

test("сбой отправки не отменяет переключение и виден в переписке", async () => {
  await patientWrites("Здравствуйте");
  globalThis.fetch = (async () =>
    new Response(JSON.stringify({ error: { code: 190, message: "token expired" } }), {
      status: 401,
    })) as typeof fetch;

  const shown = await switchConversation("take");

  assert.equal(shown.status, "human_active");
  const stored = await dentalRepository.getConversation(PRIMARY_CLINIC_ID, CONVERSATION_ID);
  assert.equal(stored?.status, "human_active", "неудачная отправка не возвращает диалог в очередь");
  assert.equal(stored?.messages.at(-1)?.deliveryStatus, "failed");
  assert.ok(stored?.messages.at(-1)?.deliveryError);
});

test("«Вернуть агенту» спрашивает, остались ли вопросы, и диалог уже у агента", async () => {
  await patientWrites("Здравствуйте, хочу записаться на чистку");
  await switchConversation("take");
  sent = [];

  const shown = await switchConversation("release");

  assert.deepEqual(sent, [HANDOVER_NOTICE.agent.ru]);
  assert.match(HANDOVER_NOTICE.agent.ru, /Если у вас больше нет вопросов/);
  assert.equal(shown.status, "agent_active");
  assert.equal(shown.messages.at(-1)?.text, HANDOVER_NOTICE.agent.ru);
});

test("повторное нажатие ничего не переключает и второй раз не пишет", async () => {
  await patientWrites("Здравствуйте");
  await switchConversation("take");
  await switchConversation("take");
  assert.equal(sent.length, 1);

  await switchConversation("release");
  await switchConversation("release");
  assert.equal(sent.length, 2);
});

test("казахоязычному пациенту сообщение уходит по-казахски", async () => {
  await patientWrites("Сәлеметсіз бе, тіс тазалау қанша тұрады?");

  await switchConversation("take");
  await switchConversation("release");

  assert.deepEqual(sent, [HANDOVER_NOTICE.staff.kk, HANDOVER_NOTICE.agent.kk]);
});

test("в черновиках и на паузе пациенту ничего не уходит, статус переключается", async () => {
  await patientWrites("Здравствуйте");
  for (const mode of ["draft", "paused"] as const) {
    await dentalRepository.updateAgentSettings(PRIMARY_CLINIC_ID, { mode });
    assert.equal((await switchConversation("take")).status, "human_active");
    assert.equal((await switchConversation("release")).status, "agent_active");
  }
  assert.deepEqual(sent, []);

  const conversation = await dentalRepository.getConversation(PRIMARY_CLINIC_ID, CONVERSATION_ID);
  assert.equal(conversation?.messages.filter((item) => item.role === "staff").length, 0);
});

test("вне окна 24 часов сообщение не отправляется — Meta его не примет", async () => {
  await dentalRepository.addHistoryMessage(PRIMARY_CLINIC_ID, CONVERSATION_ID, {
    role: "patient",
    body: "Здравствуйте",
    externalId: "wamid.old",
    createdAt: new Date(Date.now() - 2 * 24 * 60 * 60_000).toISOString(),
  });

  assert.equal((await switchConversation("take")).status, "human_active");
  assert.equal((await switchConversation("release")).status, "agent_active");
  assert.deepEqual(sent, []);
});

test("демо-диалог с замаскированным номером переключается молча", async () => {
  await dentalRepository.ensureConversation(PRIMARY_CLINIC_ID, "demo_masked", "Демо", "+7 7** *** 12 48");
  await dentalRepository.addMessage(PRIMARY_CLINIC_ID, "demo_masked", {
    role: "patient",
    body: "Здравствуйте",
  });

  const shown = await switchConversation("take", "demo_masked");
  assert.equal(shown.status, "human_active");
  assert.equal(shown.messages.at(-1)?.sender, "patient");
  assert.deepEqual(sent, []);
});

test("ответ администратора из админки не дублируется сообщением о переходе", async () => {
  await patientWrites("Здравствуйте");
  const response = await replyRoute(
    new Request(`http://localhost/api/dashboard/conversations/${CONVERSATION_ID}/reply`, {
      method: "POST",
      headers: { "content-type": "application/json", cookie: await signedInCookie() },
      body: JSON.stringify({ text: "Добрый день! Записал вас на завтра в 10:00." }),
    }) as NextRequest,
    { params: Promise.resolve({ id: CONVERSATION_ID }) },
  );
  assert.equal(response.status, 200);
  assert.deepEqual(sent, ["Добрый день! Записал вас на завтра в 10:00."]);
});

test("ночной возврат всех диалогов агенту пациентам не пишет", async () => {
  await patientWrites("Здравствуйте");
  await dentalRepository.takeConversation(PRIMARY_CLINIC_ID, CONVERSATION_ID);

  const response = await releaseHandoffsRoute(
    new Request("https://example.test/api/agent/release-handoffs"),
  );
  assert.equal(response.status, 200);
  assert.deepEqual(sent, []);
});

test("на «нет, спасибо» после возврата агент молчит, на новый вопрос отвечает", async () => {
  await patientWrites("Здравствуйте");
  await switchConversation("take");
  await switchConversation("release");

  const send = (message: string) =>
    processPatientMessage({
      clinicId: PRIMARY_CLINIC_ID,
      conversationId: CONVERSATION_ID,
      patientName: "Пациент",
      patientPhone: PHONE,
      message,
    });

  assert.equal((await send("Нет, спасибо!")).silent, true);

  const question = await send("А сколько стоит чистка?");
  assert.notEqual(question.silent, true);
  assert.ok(question.text.length > 0);
});

test("«нет, спасибо» узнаётся только сразу после сообщения о возврате", () => {
  const notice = HANDOVER_NOTICE.agent.ru;
  for (const reply of ["нет", "Нет, спасибо", "вопросов нет, спасибо", "Всё, спасибо", "жоқ, рахмет", "No, thanks"]) {
    assert.equal(isNoMoreQuestionsAfterHandover(reply, notice), true, reply);
  }
  for (const reply of ["Нет, хочу ещё записаться", "Да", "А сколько стоит чистка?"]) {
    assert.equal(isNoMoreQuestionsAfterHandover(reply, notice), false, reply);
  }
  // «Нет» на вопрос агента — это ответ, на который нужно реагировать.
  assert.equal(isNoMoreQuestionsAfterHandover("нет", "Записать вас на завтра в 10:00?"), false);
});
