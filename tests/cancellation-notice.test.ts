import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import { PATCH as patchAppointment } from "@/app/api/dashboard/appointments/[id]/route";
import { cancellationNoticeText } from "@/lib/whatsapp/cancellation-notice";
import { dentalRepository } from "@/lib/data/repository";
import { PRIMARY_CLINIC_ID } from "@/lib/data/clinic";
import { installDemoClinic, signedInCookie } from "./fixtures";

/**
 * Отмена записи администратором сообщает об этом пациенту и предлагает
 * перенос: врач не вышел, а пациент не должен узнавать об этом у двери.
 */

const PHONE = "77009998877";
const CONVERSATION_ID = `wa_${PHONE}`;
const ENV_KEYS = ["WHATSAPP_PHONE_NUMBER_ID", "WHATSAPP_ACCESS_TOKEN", "AGENT_DEFAULT_MODE"] as const;
const originalEnv = Object.fromEntries(ENV_KEYS.map((key) => [key, process.env[key]]));
const originalFetch = globalThis.fetch;

let sent: string[] = [];

beforeEach(async () => {
  installDemoClinic();
  for (const key of ENV_KEYS) delete process.env[key];
  process.env.WHATSAPP_PHONE_NUMBER_ID = "phone-cancel-test";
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
});

afterEach(() => {
  globalThis.fetch = originalFetch;
  for (const key of ENV_KEYS) {
    if (originalEnv[key] === undefined) delete process.env[key];
    else process.env[key] = originalEnv[key];
  }
});

async function openChat(firstMessage = "Здравствуйте, хочу записаться") {
  await dentalRepository.ensureConversation(PRIMARY_CLINIC_ID, CONVERSATION_ID, "Асель", PHONE);
  await dentalRepository.addMessage(PRIMARY_CLINIC_ID, CONVERSATION_ID, {
    role: "patient",
    body: firstMessage,
  });
}

async function bookAppointment() {
  return dentalRepository.createAppointment(PRIMARY_CLINIC_ID, {
    patientName: "Асель",
    patientPhone: `+${PHONE}`,
    serviceId: "service_consultation",
    startsAt: "2099-06-03T09:00:00.000Z",
    endsAt: "2099-06-03T09:30:00.000Z",
    source: "admin",
  });
}

async function patch(id: string, body: unknown) {
  const response = await patchAppointment(
    new Request(`http://localhost/api/dashboard/appointments/${id}`, {
      method: "PATCH",
      headers: { "content-type": "application/json", cookie: await signedInCookie() },
      body: JSON.stringify(body),
    }),
    { params: Promise.resolve({ id }) },
  );
  assert.equal(response.status, 200);
  return (await response.json()) as { status: string; patientNotice?: string };
}

test("отмена записи пишет пациенту и предлагает перенести", async () => {
  await openChat();
  const appointment = await bookAppointment();

  const result = await patch(appointment.id, { status: "cancelled" });

  assert.equal(result.status, "cancelled");
  assert.equal(result.patientNotice, "sent");
  assert.equal(sent.length, 1);
  assert.match(sent[0], /запись на 3 июня.*14:00 отменена/);
  assert.match(sent[0], /Хотите перенести\?/);

  const stored = await dentalRepository.getConversation(PRIMARY_CLINIC_ID, CONVERSATION_ID);
  assert.equal(stored?.messages.at(-1)?.body, sent[0], "сообщение видно в переписке");
  assert.equal(stored?.messages.at(-1)?.role, "staff");
});

test("повторная отмена и правка заметки пациенту не пишут", async () => {
  await openChat();
  const appointment = await bookAppointment();
  await patch(appointment.id, { status: "cancelled" });
  sent = [];

  const again = await patch(appointment.id, { status: "cancelled" });
  const note = await patch(appointment.id, { notes: "позвонил" });

  assert.equal(again.patientNotice, undefined);
  assert.equal(note.patientNotice, undefined);
  assert.deepEqual(sent, []);
});

test("подтверждение записи пациенту ничего не отправляет", async () => {
  await openChat();
  const appointment = await bookAppointment();
  await patch(appointment.id, { status: "pending" });
  assert.deepEqual(sent, []);
});

test("окно WhatsApp закрыто — сообщение не уходит, администратор узнаёт причину", async () => {
  // Пациент не писал вовсе: окна обслуживания нет.
  await dentalRepository.ensureConversation(PRIMARY_CLINIC_ID, CONVERSATION_ID, "Асель", PHONE);
  const appointment = await bookAppointment();

  const result = await patch(appointment.id, { status: "cancelled" });

  assert.equal(result.status, "cancelled", "отмена от этого не ломается");
  assert.equal(result.patientNotice, "service_window_closed");
  assert.deepEqual(sent, []);
});

test("нет диалога с пациентом — отмена проходит без сообщения", async () => {
  const appointment = await bookAppointment();
  const result = await patch(appointment.id, { status: "cancelled" });
  assert.equal(result.patientNotice, "no_conversation");
  assert.deepEqual(sent, []);
});

test("в режиме черновиков автоматическое сообщение не отправляется", async () => {
  await dentalRepository.updateAgentSettings(PRIMARY_CLINIC_ID, { mode: "draft" });
  await openChat();
  const appointment = await bookAppointment();
  const result = await patch(appointment.id, { status: "cancelled" });
  assert.equal(result.patientNotice, "agent_not_automatic");
  assert.deepEqual(sent, []);
});

test("пациент, писавший по-казахски, получает сообщение по-казахски", async () => {
  await openChat("Сәлеметсіз бе, қабылдауға жазылғым келеді, қанша тұрады?");
  const appointment = await bookAppointment();
  await patch(appointment.id, { status: "cancelled" });
  assert.match(sent[0], /бас тартылды/);
});

test("текст на трёх языках называет время приёма по часам клиники", () => {
  const args = ["Асель", "2099-06-03T09:00:00.000Z", "Asia/Almaty"] as const;
  assert.match(cancellationNoticeText("ru", ...args), /14:00/);
  assert.match(cancellationNoticeText("en", ...args), /cancelled/);
  assert.match(cancellationNoticeText("kk", ...args), /14:00/);
});
