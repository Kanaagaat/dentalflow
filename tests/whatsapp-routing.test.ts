import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { dentalRepository } from "@/lib/data/repository";
import { PRIMARY_CLINIC_ID } from "@/lib/data/clinic";
import { resolveChannel } from "@/lib/whatsapp/channels";
import { POST as webhookRoute } from "@/app/api/whatsapp/webhook/route";
import { installDemoClinic } from "./fixtures";

/**
 * Маршрутизация входящих по номеру.
 *
 * Meta шлёт номера всех клиник в один вебхук. Пока обработчик брал клинику из
 * константы, чужое сообщение попадало бы в диалоги основной клиники — и ответ
 * уходил бы пациенту от её имени. Здесь проверяется, что незнакомый номер
 * остаётся без обработки, а знакомый обслуживается своей клиникой.
 */

const KNOWN_PHONE_NUMBER_ID = "phone-clinic-main";
const FOREIGN_PHONE_NUMBER_ID = "phone-someone-else";

const ORIGINAL = {
  phoneNumberId: process.env.WHATSAPP_PHONE_NUMBER_ID,
  token: process.env.WHATSAPP_ACCESS_TOKEN,
  mode: process.env.AGENT_DEFAULT_MODE,
};

beforeEach(() => {
  installDemoClinic();
  process.env.WHATSAPP_PHONE_NUMBER_ID = KNOWN_PHONE_NUMBER_ID;
  // Черновики: агент отвечает в базу, но в Meta ничего не уходит — тесту не
  // нужен ни токен, ни сеть.
  process.env.AGENT_DEFAULT_MODE = "draft";
  delete process.env.WHATSAPP_ACCESS_TOKEN;
});

process.on("exit", () => {
  if (ORIGINAL.phoneNumberId !== undefined) {
    process.env.WHATSAPP_PHONE_NUMBER_ID = ORIGINAL.phoneNumberId;
  }
  if (ORIGINAL.token !== undefined) process.env.WHATSAPP_ACCESS_TOKEN = ORIGINAL.token;
  if (ORIGINAL.mode !== undefined) process.env.AGENT_DEFAULT_MODE = ORIGINAL.mode;
});

function metaPayload(phoneNumberId: string, from: string, externalId: string) {
  return {
    entry: [
      {
        changes: [
          {
            value: {
              metadata: { phone_number_id: phoneNumberId },
              contacts: [{ profile: { name: "Пациент" } }],
              messages: [
                {
                  id: externalId,
                  from,
                  type: "text",
                  text: { body: "Здравствуйте, хочу записаться" },
                },
              ],
            },
          },
        ],
      },
    ],
  };
}

function webhookRequest(payload: unknown) {
  return new Request("https://example.test/api/whatsapp/webhook", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(payload),
  });
}

test("номер из окружения обслуживает основную клинику", async () => {
  const channel = await resolveChannel(KNOWN_PHONE_NUMBER_ID);
  assert.equal(channel?.clinicId, PRIMARY_CLINIC_ID);
  assert.equal(channel?.status, "active");
});

test("незнакомый номер не достаётся клинике по умолчанию", async () => {
  assert.equal(await resolveChannel(FOREIGN_PHONE_NUMBER_ID), null);
  assert.equal(await resolveChannel(""), null);
});

test("сообщение со своего номера попадает в диалоги своей клиники", async () => {
  const response = await webhookRoute(
    webhookRequest(metaPayload(KNOWN_PHONE_NUMBER_ID, "77001234567", "wamid.known")),
  );
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), {
    ok: true,
    processed: 1,
    queued: 0,
    skipped: 0,
    humanReplies: 0,
    historyImported: 0,
    mode: "draft",
  });

  const conversation = await dentalRepository.getConversation(
    PRIMARY_CLINIC_ID,
    "wa_77001234567",
  );
  assert.ok(conversation, "диалог должен появиться в основной клинике");
});

test("сообщение с чужого номера не создаёт диалог в основной клинике", async () => {
  const response = await webhookRoute(
    webhookRequest(metaPayload(FOREIGN_PHONE_NUMBER_ID, "77009998877", "wamid.foreign")),
  );

  // 200, а не ошибка: Meta повторяла бы событие, которое всё равно некому
  // обработать, а перед пациентом чужой клиники мы ничем не обязаны.
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), {
    ok: true,
    processed: 0,
    queued: 0,
    skipped: 1,
    humanReplies: 0,
    historyImported: 0,
    mode: null,
  });

  const leaked = await dentalRepository.getConversation(
    PRIMARY_CLINIC_ID,
    "wa_77009998877",
  );
  assert.ok(!leaked, "диалог чужой клиники не должен появиться в основной");
});
