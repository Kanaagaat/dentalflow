/**
 * Очередь входящих сообщений WhatsApp.
 *
 * Вебхук отвечал Meta только после того, как агент подумал и отправил ответ,
 * а сбой посреди обработки терял сообщение. Теперь он кладёт сообщение в
 * Vercel Queues и сразу отвечает 200; агент работает в потребителе очереди с
 * повторами. Без очереди (локально, в тестах, при сбое публикации) всё
 * обрабатывается по-старому, прямо в вебхуке.
 */

import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import { NextRequest } from "next/server";
import { POST as webhookRoute } from "@/app/api/whatsapp/webhook/route";
import { dentalRepository } from "@/lib/data/repository";
import { PRIMARY_CLINIC_ID } from "@/lib/data/clinic";
import type { IncomingJob } from "@/lib/whatsapp/incoming";
import {
  INCOMING_MAX_DELIVERIES,
  INCOMING_TOPIC,
  incomingRetry,
  processQueuedIncoming,
  setIncomingQueueSender,
} from "@/lib/whatsapp/incoming-queue";
import { proxy } from "@/proxy";
import { installDemoClinic } from "./fixtures";

const PHONE_NUMBER_ID = "phone-queue-test";
const PHONE = "77008887766";
const CONVERSATION_ID = `wa_${PHONE}`;

const ENV_KEYS = [
  "WHATSAPP_PHONE_NUMBER_ID",
  "WHATSAPP_ACCESS_TOKEN",
  "WHATSAPP_APP_SECRET",
  "WHATSAPP_QUEUE",
  "AGENT_DEFAULT_MODE",
  "OPENAI_API_KEY",
  "AI_GATEWAY_API_KEY",
  "VERCEL_OIDC_TOKEN",
] as const;
const originalEnv = Object.fromEntries(ENV_KEYS.map((key) => [key, process.env[key]]));
const originalFetch = globalThis.fetch;

let sent: string[] = [];
let graphStatus = 200;
let published: Array<{ topic: string; job: IncomingJob; idempotencyKey: string }> = [];

beforeEach(async () => {
  installDemoClinic();
  for (const key of ENV_KEYS) delete process.env[key];
  process.env.WHATSAPP_PHONE_NUMBER_ID = PHONE_NUMBER_ID;
  process.env.WHATSAPP_ACCESS_TOKEN = "test-token";
  await dentalRepository.updateAgentSettings(PRIMARY_CLINIC_ID, { mode: "automatic" });

  sent = [];
  graphStatus = 200;
  published = [];
  setIncomingQueueSender(async (topic, job, options) => {
    published.push({ topic, job, idempotencyKey: options.idempotencyKey });
  });
  globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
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
  setIncomingQueueSender(null);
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

function job(externalId: string, body = "Сколько стоит консультация?"): IncomingJob {
  return {
    clinicId: PRIMARY_CLINIC_ID,
    message: { externalId, from: PHONE, patientName: "Пациент", body, phoneNumberId: PHONE_NUMBER_ID },
  };
}

test("вебхук кладёт сообщение в очередь и отвечает Meta сразу", async () => {
  const response = await webhookRoute(incoming("wamid.q.1", "Сколько стоит консультация?"));
  assert.equal(response.status, 200);
  assert.equal((await response.json()).queued, 1);

  assert.equal(published.length, 1);
  assert.equal(published[0].topic, INCOMING_TOPIC);
  assert.equal(published[0].idempotencyKey, `${PRIMARY_CLINIC_ID}:wamid.q.1`);
  assert.equal(published[0].job.message.body, "Сколько стоит консультация?");
  assert.doesNotMatch(JSON.stringify(published[0].job), /test-token/, "токен в очередь не попадает");

  // Агент ещё не отвечал: ответ готовит потребитель очереди.
  assert.deepEqual(sent, []);
  assert.equal(await dentalRepository.getConversation(PRIMARY_CLINIC_ID, CONVERSATION_ID), undefined);
});

test("потребитель отвечает пациенту, повторная доставка не шлёт ответ второй раз", async () => {
  await processQueuedIncoming(job("wamid.q.2"), { deliveryCount: 1, messageId: "m-2" });
  assert.equal(sent.length, 1);
  assert.match(sent[0], /консультаци/i);

  // Очередь доставляет «хотя бы один раз» — дубль ничего не отправляет.
  await processQueuedIncoming(job("wamid.q.2"), { deliveryCount: 2, messageId: "m-2" });
  assert.equal(sent.length, 1);
});

test("временный отказ Meta повторяется, а после последней попытки диалог уходит человеку", async () => {
  graphStatus = 500;
  await assert.rejects(
    processQueuedIncoming(job("wamid.q.3"), { deliveryCount: 1, messageId: "m-3" }),
  );
  assert.deepEqual(incomingRetry(new Error(), { deliveryCount: 1 }), { afterSeconds: 10 });

  await processQueuedIncoming(job("wamid.q.3"), {
    deliveryCount: INCOMING_MAX_DELIVERIES,
    messageId: "m-3",
  });
  const conversation = await dentalRepository.getConversation(PRIMARY_CLINIC_ID, CONVERSATION_ID);
  assert.equal(conversation?.status, "waiting_human");
  assert.match(conversation?.handoffReason ?? "", /не доставлен/);
  assert.deepEqual(incomingRetry(new Error(), { deliveryCount: INCOMING_MAX_DELIVERIES }), {
    acknowledge: true,
  });
});

test("при сбое публикации вебхук отвечает пациенту сам", async () => {
  setIncomingQueueSender(async () => {
    throw new Error("queue unavailable");
  });
  const response = await webhookRoute(incoming("wamid.q.4", "Сколько стоит консультация?"));
  assert.equal(response.status, 200);
  assert.equal((await response.json()).queued, 0);
  assert.equal(sent.length, 1);
});

test("WHATSAPP_QUEUE=off выключает очередь без новой выкладки", async () => {
  process.env.WHATSAPP_QUEUE = "off";
  await webhookRoute(incoming("wamid.q.5", "Сколько стоит консультация?"));
  assert.equal(published.length, 0);
  assert.equal(sent.length, 1);
});

test("испорченное задание и чужой номер не отправляют ничего и не повторяются", async () => {
  await processQueuedIncoming({ broken: true }, { deliveryCount: 1, messageId: "m-6" });
  await processQueuedIncoming(
    { ...job("wamid.q.6"), message: { ...job("wamid.q.6").message, phoneNumberId: "phone-unknown" } },
    { deliveryCount: 1, messageId: "m-7" },
  );
  assert.deepEqual(sent, []);
});

test("vercel.json регистрирует потребителя с теми же топиком и числом попыток", () => {
  const config = JSON.parse(readFileSync(resolve("vercel.json"), "utf8")) as {
    functions?: Record<string, { experimentalTriggers?: Array<Record<string, unknown>> }>;
  };
  const entries = Object.entries(config.functions ?? {}).filter(([, value]) =>
    value.experimentalTriggers?.some((trigger) => trigger.topic === INCOMING_TOPIC),
  );
  assert.equal(entries.length, 1, "один потребитель на топик");
  const [path, value] = entries[0];
  assert.ok(existsSync(resolve(path)), `файл потребителя ${path} существует`);
  const trigger = value.experimentalTriggers?.find((item) => item.topic === INCOMING_TOPIC);
  assert.equal(trigger?.type, "queue/v2beta");
  assert.equal(trigger?.maxDeliveries, INCOMING_MAX_DELIVERIES);

  // Инфраструктура очереди приходит без куки — proxy не должен её остановить.
  const response = proxy(new NextRequest("https://example.test/api/queues/whatsapp-incoming", { method: "POST" }));
  assert.equal(response.headers.get("x-middleware-next"), "1");
});
