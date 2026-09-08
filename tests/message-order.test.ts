import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { processPatientMessage } from "@/lib/agent/process-message";
import { dentalRepository } from "@/lib/data/repository";
import { PRIMARY_CLINIC_ID } from "@/lib/data/clinic";
import { installDemoClinic } from "./fixtures";

/**
 * Агент должен отвечать на текущее сообщение, а не на предыдущее.
 *
 * История для модели и определение языка берутся из снимка диалога. Когда снимок
 * читался до записи входящего сообщения, он на одну реплику отставал: пациент
 * спрашивал про брекеты, а агент отвечал про время из прошлого вопроса, и только
 * следующим сообщением доходил до брекетов.
 *
 * На хранилище в памяти это не воспроизводилось: оно отдавало живой объект,
 * который дописывался сам. Postgres отдаёт копию — и расхождение вылезло только
 * в проде. Теперь обе реализации отдают копии, и порядок проверяется здесь.
 */

beforeEach(() => {
  installDemoClinic();
  delete process.env.OPENAI_API_KEY;
  delete process.env.AI_GATEWAY_API_KEY;
  delete process.env.VERCEL_OIDC_TOKEN;
});

const PATIENT = {
  clinicId: PRIMARY_CLINIC_ID,
  patientName: "Пациент",
  patientPhone: "+7 700 000 00 00",
} as const;

test("входящее сообщение попадает в диалог до того, как агент готовит ответ", async () => {
  const conversationId = "order_snapshot";
  await processPatientMessage({
    ...PATIENT,
    conversationId,
    message: "Сколько стоит лечение кариеса?",
  });

  const conversation = await dentalRepository.getConversation(
    PRIMARY_CLINIC_ID,
    conversationId,
  );
  const patientMessages = conversation?.messages.filter(
    (item) => item.role === "patient",
  );

  assert.equal(patientMessages?.length, 1);
  assert.equal(patientMessages?.[0].body, "Сколько стоит лечение кариеса?");
  // Ответ агента идёт после вопроса, а не перед ним.
  assert.equal(conversation?.messages.at(0)?.role, "patient");
  assert.equal(conversation?.messages.at(-1)?.role, "agent");
});

test("текущее сообщение участвует в определении языка ответа", async () => {
  // Прямая проверка сдвига на пути без ИИ-ключа.
  //
  // При работе с черновиком записи язык берётся из последних реплик пациента,
  // включая текущую. Пациент начинает по-русски, а отказывается по-казахски:
  // «керек емес» — это одновременно отмена записи и казахский текст. Если снимок
  // диалога отстаёт на одну реплику, текущего сообщения в нём нет, и агент
  // отвечает на отказ по-русски.
  const conversationId = "order_language";

  const offer = await processPatientMessage({
    ...PATIENT,
    conversationId,
    message: "Хочу записаться на лечение кариеса",
  });
  assert.ok(offer.slots?.length, "агент должен предложить время и создать черновик");

  const reply = await processPatientMessage({
    ...PATIENT,
    conversationId,
    message: "керек емес",
  });

  assert.match(
    reply.text,
    /Жақсы, жазба жасамаймын/,
    "отказ пришёл на казахском — ответ должен быть на нём же",
  );
});

test("два вопроса подряд получают каждый свой ответ", async () => {
  const conversationId = "order_two_questions";

  const first = await processPatientMessage({
    ...PATIENT,
    conversationId,
    message: "Сколько стоит лечение кариеса?",
  });
  assert.match(first.text, /18\s?000/, "первый ответ — про цену лечения кариеса");

  const second = await processPatientMessage({
    ...PATIENT,
    conversationId,
    message: "Вы ставите брекеты?",
  });
  assert.match(
    second.text,
    /ортодонт|брекет/i,
    "второй ответ — про брекеты, а не повтор первого",
  );
  assert.doesNotMatch(
    second.text,
    /18\s?000/,
    "второй ответ не должен повторять цену из предыдущего вопроса",
  );
});

test("репозиторий отдаёт копию диалога, а не внутренний объект", async () => {
  // Инвариант, который держит всё вышеописанное: правка полученного объекта не
  // должна доходить до хранилища. Обратное поведение маскировало расхождение
  // между реализациями до самого прода.
  const conversationId = "order_isolation";
  await dentalRepository.ensureConversation(
    PRIMARY_CLINIC_ID,
    conversationId,
    "Пациент",
    "+7 700 000 00 00",
  );

  const snapshot = await dentalRepository.getConversation(
    PRIMARY_CLINIC_ID,
    conversationId,
  );
  assert.ok(snapshot);
  snapshot.intent = "подменённое значение";
  snapshot.messages.push({
    id: "подделка",
    clinicId: PRIMARY_CLINIC_ID,
    conversationId,
    role: "patient",
    body: "этого сообщения не было",
    createdAt: new Date().toISOString(),
  });

  const stored = await dentalRepository.getConversation(
    PRIMARY_CLINIC_ID,
    conversationId,
  );
  assert.equal(stored?.intent, "Новый запрос");
  assert.equal(stored?.messages.length, 0);
});
