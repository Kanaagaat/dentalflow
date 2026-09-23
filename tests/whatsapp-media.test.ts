/**
 * Голосовые, фото и нажатые кнопки.
 *
 * Вебхук разбирал только текст: голосовое пациента — самый обычный способ
 * писать в WhatsApp — пропадало без ответа и без следа в админке, а нажатие
 * кнопки в сообщении не доходило до агента вовсе.
 */

import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { ASK_FOR_TEXT, PASS_TO_ADMIN } from "@/lib/agent/attachments";
import { processPatientMessage } from "@/lib/agent/process-message";
import { dentalRepository } from "@/lib/data/repository";
import { PRIMARY_CLINIC_ID } from "@/lib/data/clinic";
import { extractTextMessages } from "@/lib/whatsapp/meta";
import { installDemoClinic } from "./fixtures";

beforeEach(() => {
  installDemoClinic();
  delete process.env.OPENAI_API_KEY;
  delete process.env.AI_GATEWAY_API_KEY;
  delete process.env.VERCEL_OIDC_TOKEN;
});

function payload(messages: unknown[]) {
  return {
    entry: [
      {
        changes: [
          {
            field: "messages",
            value: {
              metadata: { phone_number_id: "phone-1" },
              contacts: [{ profile: { name: "Пациент" }, wa_id: "77001112200" }],
              messages,
            },
          },
        ],
      },
    ],
  };
}

const base = { from: "77001112200", timestamp: "1757400000" };

test("голосовое, фото с подписью и кнопки попадают к агенту, реакции — нет", () => {
  const extracted = extractTextMessages(
    payload([
      { ...base, id: "wamid.voice", type: "audio", audio: { id: "media-1", voice: true } },
      { ...base, id: "wamid.photo", type: "image", image: { id: "media-2", caption: "сколько стоит исправить?" } },
      { ...base, id: "wamid.button", type: "interactive", interactive: { type: "button_reply", button_reply: { id: "b1", title: "Подтвердить" } } },
      { ...base, id: "wamid.template", type: "button", button: { text: "Перенести запись", payload: "x" } },
      { ...base, id: "wamid.reaction", type: "reaction", reaction: { emoji: "👍", message_id: "wamid.x" } },
      { ...base, id: "wamid.sticker", type: "sticker", sticker: { id: "media-3" } },
    ]),
  );

  assert.deepEqual(
    extracted.map((item) => [item.externalId, item.body, item.attachment ?? null]),
    [
      ["wamid.voice", "[Голосовое сообщение]", "audio"],
      ["wamid.photo", "[Фото] сколько стоит исправить?", "image"],
      ["wamid.button", "Подтвердить", null],
      ["wamid.template", "Перенести запись", null],
    ],
  );
});

test("на первое голосовое агент просит написать текстом, на второе — зовёт человека", async () => {
  const conversationId = "wa_77001112200";
  const send = (externalId: string) =>
    processPatientMessage({
      clinicId: PRIMARY_CLINIC_ID,
      conversationId,
      patientName: "Пациент",
      patientPhone: "77001112200",
      message: "[Голосовое сообщение]",
      attachment: "audio",
      externalId,
    });

  const first = await send("wamid.voice.1");
  assert.equal(first.text, ASK_FOR_TEXT.ru);
  assert.equal(first.handoff, false);
  const afterFirst = await dentalRepository.getConversation(PRIMARY_CLINIC_ID, conversationId);
  assert.equal(afterFirst?.status, "agent_active");
  assert.equal(afterFirst?.messages[0].body, "[Голосовое сообщение]", "след обращения в переписке");

  const second = await send("wamid.voice.2");
  assert.equal(second.text, PASS_TO_ADMIN.ru);
  assert.equal(second.handoff, true);
  const afterSecond = await dentalRepository.getConversation(PRIMARY_CLINIC_ID, conversationId);
  assert.equal(afterSecond?.status, "waiting_human");
  assert.equal(afterSecond?.intent, "Голосовое сообщение");
});

test("голосовое в диалоге сотрудника агент не комментирует", async () => {
  const conversationId = "wa_77001112201";
  await dentalRepository.ensureConversation(PRIMARY_CLINIC_ID, conversationId, "Пациент", "77001112201");
  await dentalRepository.takeConversation(PRIMARY_CLINIC_ID, conversationId);

  const reply = await processPatientMessage({
    clinicId: PRIMARY_CLINIC_ID,
    conversationId,
    patientName: "Пациент",
    patientPhone: "77001112201",
    message: "[Голосовое сообщение]",
    attachment: "audio",
  });
  assert.equal(reply.silent, true);
});
