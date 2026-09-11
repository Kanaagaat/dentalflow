import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { dentalRepository } from "@/lib/data/repository";
import { DEMO_CLINIC_ID } from "@/lib/data/seed";
import { getDashboardConversation } from "@/lib/dashboard-view";
import { deliverMessage, recordDraft } from "@/lib/whatsapp/delivery";
import { POST as replyRoute } from "@/app/api/dashboard/conversations/[id]/reply/route";
import type { NextRequest } from "next/server";

const CONVERSATION_ID = "wa_77066314030";
const PHONE = "77066314030";

beforeEach(() => {
  globalThis.dentalFlowStore = undefined;
  delete process.env.WHATSAPP_ACCESS_TOKEN;
  delete process.env.WHATSAPP_PHONE_NUMBER_ID;
  dentalRepository.ensureConversation(DEMO_CLINIC_ID, CONVERSATION_ID, "Тест", PHONE);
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

test("пауза агента объясняется отдельной причиной", () => {
  const message = addAgentMessage();
  const outcome = recordDraft({
    clinicId: DEMO_CLINIC_ID,
    conversationId: CONVERSATION_ID,
    messageId: message.id,
    mode: "paused",
  });

  assert.match(outcome.error ?? "", /паузе/);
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
  assert.equal(
    after?.messages.find((item) => item.id === patient.id)?.delivery,
    null,
  );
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
