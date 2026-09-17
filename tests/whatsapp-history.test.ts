import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { dentalRepository } from "@/lib/data/repository";
import { PRIMARY_CLINIC_ID } from "@/lib/data/clinic";
import { POST as webhookRoute } from "@/app/api/whatsapp/webhook/route";
import { installDemoClinic } from "./fixtures";

/**
 * Синхронизация истории переписки (Coexistence, поле вебхука `history`).
 *
 * Проверяется то, чем перенос истории отличается от обычного сообщения:
 * сохраняется исходная дата, а не время получения вебхука; повтор той же
 * порции не создаёт дубликат; агент не отвечает на чужой разговор
 * многомесячной давности.
 */

const PHONE_NUMBER_ID = "phone-clinic-main";
const PATIENT_PHONE = "77001234567";

const ORIGINAL = {
  phoneNumberId: process.env.WHATSAPP_PHONE_NUMBER_ID,
  mode: process.env.AGENT_DEFAULT_MODE,
};

beforeEach(() => {
  installDemoClinic();
  process.env.WHATSAPP_PHONE_NUMBER_ID = PHONE_NUMBER_ID;
  process.env.AGENT_DEFAULT_MODE = "draft";
});

process.on("exit", () => {
  if (ORIGINAL.phoneNumberId !== undefined) {
    process.env.WHATSAPP_PHONE_NUMBER_ID = ORIGINAL.phoneNumberId;
  }
  if (ORIGINAL.mode !== undefined) process.env.AGENT_DEFAULT_MODE = ORIGINAL.mode;
});

function historyMessage(input: {
  id: string;
  from: string;
  to?: string;
  timestamp: number;
  type?: string;
  body?: string;
  fromMe?: boolean;
}) {
  return {
    id: input.id,
    from: input.from,
    to: input.to,
    timestamp: String(input.timestamp),
    type: input.type ?? "text",
    text: input.body === undefined ? undefined : { body: input.body },
    history_context: input.fromMe === undefined ? undefined : { from_me: input.fromMe },
  };
}

function historyPayload(messages: ReturnType<typeof historyMessage>[], progress = 100) {
  return {
    entry: [
      {
        changes: [
          {
            value: {
              metadata: { phone_number_id: PHONE_NUMBER_ID },
              history: [
                {
                  metadata: { phase: 1, chunk_order: 0, progress },
                  threads: [{ id: PATIENT_PHONE, messages }],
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

test("история пациента и клиники сохраняется с исходной датой и ролью", async () => {
  const response = await webhookRoute(
    webhookRequest(
      historyPayload([
        historyMessage({
          id: "wamid.hist.patient",
          from: PATIENT_PHONE,
          timestamp: 1_700_000_000,
          body: "Здравствуйте, сколько стоит чистка?",
        }),
        historyMessage({
          id: "wamid.hist.staff",
          from: "77009999999",
          to: PATIENT_PHONE,
          timestamp: 1_700_000_100,
          body: "Добрый день, 15000 тенге",
          fromMe: true,
        }),
      ]),
    ),
  );

  assert.equal(response.status, 200);
  const body = (await response.json()) as { historyImported: number };
  assert.equal(body.historyImported, 2);

  const conversation = await dentalRepository.getConversation(
    PRIMARY_CLINIC_ID,
    `wa_${PATIENT_PHONE}`,
  );
  assert.ok(conversation);
  assert.equal(conversation.messages.length, 2);
  assert.equal(conversation.messages[0]?.role, "patient");
  assert.equal(conversation.messages[0]?.createdAt, new Date(1_700_000_000 * 1000).toISOString());
  assert.equal(conversation.messages[1]?.role, "staff");
  assert.equal(conversation.messages[1]?.createdAt, new Date(1_700_000_100 * 1000).toISOString());

  // Агент не должен был увидеть историю как новое обращение.
  assert.ok(!conversation.messages.some((item) => item.role === "agent"));
  assert.equal(conversation.status, "agent_active");
});

test("повторная порция синхронизации не создаёт дубликат", async () => {
  const payload = historyPayload([
    historyMessage({
      id: "wamid.hist.retry",
      from: PATIENT_PHONE,
      timestamp: 1_700_000_000,
      body: "Есть свободное время завтра?",
    }),
  ]);

  const first = await webhookRoute(webhookRequest(payload));
  assert.equal((await first.json()).historyImported, 1);

  const second = await webhookRoute(webhookRequest(payload));
  assert.equal((await second.json()).historyImported, 0);

  const conversation = await dentalRepository.getConversation(
    PRIMARY_CLINIC_ID,
    `wa_${PATIENT_PHONE}`,
  );
  assert.equal(conversation?.messages.length, 1);
});

test("порции не по порядку встают в переписке на своё место по дате", async () => {
  await webhookRoute(
    webhookRequest(
      historyPayload([
        historyMessage({
          id: "wamid.hist.later",
          from: PATIENT_PHONE,
          timestamp: 1_700_000_200,
          body: "Второе по времени сообщение",
        }),
      ]),
    ),
  );
  await webhookRoute(
    webhookRequest(
      historyPayload([
        historyMessage({
          id: "wamid.hist.earlier",
          from: PATIENT_PHONE,
          timestamp: 1_700_000_100,
          body: "Первое по времени сообщение",
        }),
      ]),
    ),
  );

  const conversation = await dentalRepository.getConversation(
    PRIMARY_CLINIC_ID,
    `wa_${PATIENT_PHONE}`,
  );
  assert.equal(conversation?.messages.map((item) => item.body).join(" | "), [
    "Первое по времени сообщение",
    "Второе по времени сообщение",
  ].join(" | "));
});

test("сообщения не-текстового типа в истории пропускаются", async () => {
  const response = await webhookRoute(
    webhookRequest(
      historyPayload([
        historyMessage({
          id: "wamid.hist.image",
          from: PATIENT_PHONE,
          timestamp: 1_700_000_000,
          type: "image",
          body: undefined,
        }),
      ]),
    ),
  );

  assert.equal((await response.json()).historyImported, 0);
  const conversation = await dentalRepository.getConversation(
    PRIMARY_CLINIC_ID,
    `wa_${PATIENT_PHONE}`,
  );
  assert.ok(!conversation, "сообщение без текста не должно создавать диалог");
});
