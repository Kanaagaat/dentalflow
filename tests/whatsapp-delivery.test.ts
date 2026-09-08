import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { dentalRepository } from "@/lib/data/repository";
import { DEMO_CLINIC_ID } from "@/lib/data/seed";
import { getDashboardConversation } from "@/lib/dashboard-view";
import { deliverMessage, draftReason, recordDraft } from "@/lib/whatsapp/delivery";
import { POST as replyRoute } from "@/app/api/dashboard/conversations/[id]/reply/route";
import type { NextRequest } from "next/server";

const CONVERSATION_ID = "wa_77001234567";
const PHONE = "77001234567";
const mutableEnv = process.env as unknown as Record<string, string | undefined>;

const ORIGINAL = {
  mode: process.env.AGENT_DEFAULT_MODE,
  token: process.env.WHATSAPP_ACCESS_TOKEN,
  phoneNumberId: process.env.WHATSAPP_PHONE_NUMBER_ID,
  nodeEnv: process.env.NODE_ENV,
};

beforeEach(() => {
  globalThis.dentalFlowStore = undefined;
  delete process.env.AGENT_DEFAULT_MODE;
  delete process.env.WHATSAPP_ACCESS_TOKEN;
  delete process.env.WHATSAPP_PHONE_NUMBER_ID;
  if (ORIGINAL.nodeEnv === undefined) delete mutableEnv.NODE_ENV;
  else mutableEnv.NODE_ENV = ORIGINAL.nodeEnv;
  dentalRepository.ensureConversation(DEMO_CLINIC_ID, CONVERSATION_ID, "Тест", PHONE);
});

process.on("exit", () => {
  if (ORIGINAL.mode !== undefined) process.env.AGENT_DEFAULT_MODE = ORIGINAL.mode;
  if (ORIGINAL.token !== undefined) process.env.WHATSAPP_ACCESS_TOKEN = ORIGINAL.token;
  if (ORIGINAL.phoneNumberId !== undefined) {
    process.env.WHATSAPP_PHONE_NUMBER_ID = ORIGINAL.phoneNumberId;
  }
  if (ORIGINAL.nodeEnv !== undefined) mutableEnv.NODE_ENV = ORIGINAL.nodeEnv;
});

function addAgentMessage(body = "Ответ агента") {
  return dentalRepository.addMessage(DEMO_CLINIC_ID, CONVERSATION_ID, {
    role: "agent",
    body,
  });
}

/** Route handlers Next.js — обычные функции: их можно вызвать напрямую. */
function replyRequest(body: unknown) {
  return replyRoute(
    new Request("http://localhost/api/dashboard/conversations/x/reply", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    }) as NextRequest,
    { params: Promise.resolve({ id: CONVERSATION_ID }) },
  );
}

test("режим черновиков виден в самом сообщении, а не только в логах", () => {
  const message = addAgentMessage();
  const outcome = recordDraft({
    clinicId: DEMO_CLINIC_ID,
    conversationId: CONVERSATION_ID,
    messageId: message.id,
    mode: "draft",
  });

  assert.equal(outcome.status, "draft");
  assert.match(outcome.error ?? "", /Черновики/);
  const stored = dentalRepository.getMessage(DEMO_CLINIC_ID, CONVERSATION_ID, message.id);
  assert.equal(stored?.deliveryStatus, "draft");
});

test("причина называет AGENT_DEFAULT_MODE, когда режим задан окружением", () => {
  assert.doesNotMatch(draftReason("draft"), /AGENT_DEFAULT_MODE/);

  process.env.AGENT_DEFAULT_MODE = "draft";
  assert.match(draftReason("draft"), /AGENT_DEFAULT_MODE=draft/);
  assert.match(draftReason("draft"), /перебивает настройку из админки/);

  process.env.AGENT_DEFAULT_MODE = "paused";
  assert.match(draftReason("paused"), /AGENT_DEFAULT_MODE=paused/);
});

test("глобальная пауза блокирует ручную исходящую отправку", async () => {
  const message = addAgentMessage();
  process.env.AGENT_DEFAULT_MODE = "paused";
  process.env.WHATSAPP_ACCESS_TOKEN = "EAAtest";
  process.env.WHATSAPP_PHONE_NUMBER_ID = "123";

  const outcome = await deliverMessage({
    clinicId: DEMO_CLINIC_ID,
    conversationId: CONVERSATION_ID,
    messageId: message.id,
    to: PHONE,
    body: message.body,
  });

  assert.equal(outcome.status, "failed");
  assert.match(outcome.error ?? "", /Глобальная пауза/);
});

test("без токена отправка честно падает и причина сохраняется в диалоге", async () => {
  const message = addAgentMessage();
  const outcome = await deliverMessage({
    clinicId: DEMO_CLINIC_ID,
    conversationId: CONVERSATION_ID,
    messageId: message.id,
    to: PHONE,
    body: "Ответ агента",
  });

  assert.equal(outcome.status, "failed");
  assert.match(outcome.error ?? "", /WHATSAPP_ACCESS_TOKEN/);
  const stored = dentalRepository.getMessage(DEMO_CLINIC_ID, CONVERSATION_ID, message.id);
  assert.equal(stored?.deliveryStatus, "failed");
  assert.equal(stored?.deliveryError, outcome.error);
});

test("замаскированный демо-номер не уходит в Meta", async () => {
  dentalRepository.ensureConversation(DEMO_CLINIC_ID, "demo", "Демо", "+7 7** *** 12 48");
  const message = dentalRepository.addMessage(DEMO_CLINIC_ID, "demo", {
    role: "agent",
    body: "Ответ",
  });
  process.env.WHATSAPP_ACCESS_TOKEN = "EAAtest";
  process.env.WHATSAPP_PHONE_NUMBER_ID = "123";

  const outcome = await deliverMessage({
    clinicId: DEMO_CLINIC_ID,
    conversationId: "demo",
    messageId: message.id,
    to: "+7 7** *** 12 48",
    body: "Ответ",
  });

  assert.equal(outcome.status, "failed");
  assert.match(outcome.error ?? "", /замаскирован/);
});

test("повтор webhook не отправляет пациенту то же сообщение дважды", async () => {
  const message = addAgentMessage();
  dentalRepository.setMessageDelivery(DEMO_CLINIC_ID, CONVERSATION_ID, message.id, {
    status: "sent",
  });
  process.env.WHATSAPP_ACCESS_TOKEN = "EAAtest";
  process.env.WHATSAPP_PHONE_NUMBER_ID = "123";

  // Токен заведомо нерабочий: если бы вызов дошёл до Meta, получили бы failed.
  const outcome = await deliverMessage({
    clinicId: DEMO_CLINIC_ID,
    conversationId: CONVERSATION_ID,
    messageId: message.id,
    to: PHONE,
    body: "Ответ агента",
  });

  assert.equal(outcome.status, "sent");
});

test("ответ агента на конкретное сообщение Meta находится по externalId", () => {
  dentalRepository.addMessage(DEMO_CLINIC_ID, CONVERSATION_ID, {
    role: "patient",
    body: "Здравствуйте",
    externalId: "wamid.1",
  });
  const reply = dentalRepository.addMessage(DEMO_CLINIC_ID, CONVERSATION_ID, {
    role: "agent",
    body: "Здравствуйте! Чем помочь?",
    replyToExternalId: "wamid.1",
  });

  assert.equal(
    dentalRepository.findReplyMessage(DEMO_CLINIC_ID, "wamid.1")?.id,
    reply.id,
  );
  assert.equal(dentalRepository.findReplyMessage(DEMO_CLINIC_ID, "wamid.404"), null);
});

test("статус доставки доезжает до админки", () => {
  const message = addAgentMessage();
  recordDraft({
    clinicId: DEMO_CLINIC_ID,
    conversationId: CONVERSATION_ID,
    messageId: message.id,
    mode: "draft",
  });

  const conversation = getDashboardConversation(CONVERSATION_ID);
  const mapped = conversation?.messages.find((item) => item.id === message.id);
  assert.equal(mapped?.delivery?.status, "draft");
  assert.match(mapped?.delivery?.error ?? "", /Черновики/);

  const patient = dentalRepository.addMessage(DEMO_CLINIC_ID, CONVERSATION_ID, {
    role: "patient",
    body: "Здравствуйте",
  });
  const after = getDashboardConversation(CONVERSATION_ID);
  // У входящих доставки нет — админка не должна показывать им статус.
  assert.equal(after?.messages.find((item) => item.id === patient.id)?.delivery, null);
});

test("ответ администратора сохраняется, берёт диалог и показывает причину сбоя", async () => {
  const response = await replyRequest({ text: "  Здравствуйте, записал вас  " });
  assert.equal(response.status, 200);

  const result = (await response.json()) as {
    conversation: { status: string; messages: Array<{ sender: string; text: string }> };
    delivery: { status: string; error: string | null };
  };

  const last = result.conversation.messages.at(-1);
  assert.equal(last?.sender, "staff");
  assert.equal(last?.text, "Здравствуйте, записал вас");
  assert.equal(result.conversation.status, "human_active");
  // Токена нет, поэтому отправка не удалась — и это видно, а не проглочено.
  assert.equal(result.delivery.status, "failed");
  assert.match(result.delivery.error ?? "", /WHATSAPP_ACCESS_TOKEN/);
});

test("черновик агента отправляется по кнопке и не отправляется дважды", async () => {
  const message = addAgentMessage("Свободно завтра в 10:00");
  recordDraft({
    clinicId: DEMO_CLINIC_ID,
    conversationId: CONVERSATION_ID,
    messageId: message.id,
    mode: "draft",
  });

  const first = await replyRequest({ messageId: message.id });
  assert.equal(first.status, 200);
  const result = (await first.json()) as { delivery: { status: string } };
  assert.equal(result.delivery.status, "failed");

  dentalRepository.setMessageDelivery(DEMO_CLINIC_ID, CONVERSATION_ID, message.id, {
    status: "sent",
  });
  const second = await replyRequest({ messageId: message.id });
  assert.equal(second.status, 409);
});

test("пустой ответ и сообщение пациента отправить нельзя", async () => {
  assert.equal((await replyRequest({ text: "   " })).status, 400);
  assert.equal((await replyRequest({})).status, 400);

  const patient = dentalRepository.addMessage(DEMO_CLINIC_ID, CONVERSATION_ID, {
    role: "patient",
    body: "Здравствуйте",
  });
  assert.equal((await replyRequest({ messageId: patient.id })).status, 400);
  assert.equal((await replyRequest({ messageId: "нет-такого" })).status, 404);
});

test("production endpoint ручной отправки закрыт до авторизации", async () => {
  mutableEnv.NODE_ENV = "production";
  const before = dentalRepository
    .getConversation(DEMO_CLINIC_ID, CONVERSATION_ID)?.messages.length;

  const response = await replyRequest({ text: "Этот ответ не должен сохраниться" });

  assert.equal(response.status, 503);
  assert.equal(
    dentalRepository.getConversation(DEMO_CLINIC_ID, CONVERSATION_ID)?.messages.length,
    before,
  );
});
