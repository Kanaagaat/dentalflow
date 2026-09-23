/**
 * Повтор вебхука Meta и то, что в итоге уходит пациенту.
 *
 * Meta повторяет событие при ответе 5xx или по таймауту — в том числе пока
 * первая обработка ещё ждёт модель. Для повтора без готового ответа агент
 * возвращал служебную фразу «Сообщение уже обработано.», а вебхук отправлял её
 * пациенту в WhatsApp. Чаще всего это случалось в диалогах, которые ведёт
 * администратор: там ответа агента нет намеренно.
 */

import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import { processPatientMessage } from "@/lib/agent/process-message";
import { POST as webhookRoute } from "@/app/api/whatsapp/webhook/route";
import { dentalRepository } from "@/lib/data/repository";
import { PRIMARY_CLINIC_ID } from "@/lib/data/clinic";
import { installDemoClinic } from "./fixtures";

const PHONE_NUMBER_ID = "phone-retry-test";
const PHONE = "77009998877";
const CONVERSATION_ID = `wa_${PHONE}`;

const ENV_KEYS = [
  "WHATSAPP_PHONE_NUMBER_ID",
  "WHATSAPP_ACCESS_TOKEN",
  "WHATSAPP_APP_SECRET",
  "AGENT_DEFAULT_MODE",
  "OPENAI_API_KEY",
  "AI_GATEWAY_API_KEY",
  "VERCEL_OIDC_TOKEN",
] as const;
const originalEnv = Object.fromEntries(ENV_KEYS.map((key) => [key, process.env[key]]));
const originalFetch = globalThis.fetch;

/** Тексты, которые ушли пациенту через Graph API. */
let sent: string[] = [];
/** Ответ Graph API на следующую отправку. */
let graphStatus = 200;

beforeEach(async () => {
  installDemoClinic();
  for (const key of ENV_KEYS) delete process.env[key];
  process.env.WHATSAPP_PHONE_NUMBER_ID = PHONE_NUMBER_ID;
  process.env.WHATSAPP_ACCESS_TOKEN = "test-token";
  await dentalRepository.updateAgentSettings(PRIMARY_CLINIC_ID, { mode: "automatic" });

  sent = [];
  graphStatus = 200;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    assert.match(String(input), /graph\.facebook\.com/);
    const body = JSON.parse(String(init?.body ?? "{}")) as { text?: { body?: string } };
    if (graphStatus !== 200) {
      return new Response(JSON.stringify({ error: { code: 1 } }), { status: graphStatus });
    }
    sent.push(body.text?.body ?? "");
    return new Response(JSON.stringify({ messages: [{ id: `wamid.out.${sent.length}` }] }), {
      status: 200,
    });
  }) as typeof fetch;
});

afterEach(() => {
  globalThis.fetch = originalFetch;
  for (const key of ENV_KEYS) {
    if (originalEnv[key] === undefined) delete process.env[key];
    else process.env[key] = originalEnv[key];
  }
});

function incoming(externalId: string, body: string) {
  return new Request("https://example.test/api/whatsapp/webhook", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      entry: [
        {
          changes: [
            {
              field: "messages",
              value: {
                metadata: { phone_number_id: PHONE_NUMBER_ID },
                contacts: [{ profile: { name: "Пациент" }, wa_id: PHONE }],
                messages: [
                  { id: externalId, from: PHONE, timestamp: "1757400000", type: "text", text: { body } },
                ],
              },
            },
          ],
        },
      ],
    }),
  });
}

async function takenConversation() {
  await dentalRepository.ensureConversation(PRIMARY_CLINIC_ID, CONVERSATION_ID, "Пациент", PHONE);
  await dentalRepository.takeConversation(PRIMARY_CLINIC_ID, CONVERSATION_ID);
}

test("повтор без готового ответа молчит, а не пишет «уже обработано»", async () => {
  await takenConversation();
  const input = {
    clinicId: PRIMARY_CLINIC_ID,
    conversationId: CONVERSATION_ID,
    patientName: "Пациент",
    patientPhone: PHONE,
    message: "спасибо, жду",
    externalId: "wamid.in.silent",
  };

  const first = await processPatientMessage(input);
  const retry = await processPatientMessage(input);

  assert.equal(first.silent, true);
  assert.equal(retry.duplicate, true);
  assert.equal(retry.silent, true);
  assert.equal(retry.text, "");
});

test("ретрай вебхука в диалоге администратора ничего не отправляет пациенту", async () => {
  await takenConversation();

  assert.equal((await webhookRoute(incoming("wamid.in.1", "спасибо, жду"))).status, 200);
  assert.equal((await webhookRoute(incoming("wamid.in.1", "спасибо, жду"))).status, 200);

  assert.deepEqual(sent, []);
});

test("ретрай после сбоя доставки повторяет тот же ответ агента", async () => {
  graphStatus = 500;
  const failed = await webhookRoute(incoming("wamid.in.2", "Сколько стоит консультация?"));
  assert.equal(failed.status, 503, "временный сбой Meta — просим повторить");
  assert.deepEqual(sent, []);

  graphStatus = 200;
  const retried = await webhookRoute(incoming("wamid.in.2", "Сколько стоит консультация?"));
  assert.equal(retried.status, 200);
  assert.equal(sent.length, 1);
  assert.match(sent[0], /консультаци/i);
  assert.doesNotMatch(sent[0], /уже обработано/);
});

test("агент не пишет поверх администратора даже на срочные фразы", async () => {
  await takenConversation();

  await webhookRoute(incoming("wamid.in.3", "позовите администратора"));
  await webhookRoute(incoming("wamid.in.4", "мне очень плохо"));

  assert.deepEqual(sent, []);
  const conversation = await dentalRepository.getConversation(PRIMARY_CLINIC_ID, CONVERSATION_ID);
  assert.equal(conversation?.status, "human_active", "диалог остаётся у сотрудника");
});
