/**
 * Отказ и сомнение не превращаются в запись.
 *
 * Список согласий искал слово целиком, и «Не согласен», «не верно», «не ок»
 * находили в нём «согласен», «верно», «ок». В живом прогоне пациент после
 * карточки «Подтверждаете запись?» писал «Не согласен» или «Давайте я
 * подумаю» — и получал «✅ Запись подтверждена!» с занятым слотом.
 */

import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import {
  declinesOrHesitates,
  isBookingCancellation,
  isExplicitBookingConfirmation,
} from "@/lib/agent/booking-dialog";
import { processPatientMessage } from "@/lib/agent/process-message";
import { hasExplicitConfirmation } from "@/lib/security/tool-authorization";
import { dentalRepository } from "@/lib/data/repository";
import { PRIMARY_CLINIC_ID } from "@/lib/data/clinic";
import { installDemoClinic } from "./fixtures";

beforeEach(() => {
  installDemoClinic();
  delete process.env.OPENAI_API_KEY;
  delete process.env.AI_GATEWAY_API_KEY;
  delete process.env.VERCEL_OIDC_TOKEN;
});

const REFUSALS = [
  "Не согласен",
  "не согласна",
  "не верно",
  "Не беру",
  "не ок",
  "не устраивает",
  "Не очень подходит",
  "нет",
];
const HESITATIONS = [
  "Давайте я подумаю",
  "ок, подумаю",
  "Пока не знаю",
  "не уверена",
  "подождите",
  "let me think",
];
const CONFIRMATIONS = ["да", "Да, подходит", "ок", "подтверждаю", "согласен", "не против", "yes"];

test("отказ и сомнение не считаются согласием ни одной из проверок", () => {
  for (const message of [...REFUSALS, ...HESITATIONS]) {
    assert.equal(isExplicitBookingConfirmation(message), false, message);
    assert.equal(hasExplicitConfirmation(message), false, message);
    assert.equal(declinesOrHesitates(message), true, message);
  }
});

test("обычное согласие по-прежнему согласие", () => {
  for (const message of CONFIRMATIONS) {
    assert.equal(isExplicitBookingConfirmation(message), true, message);
    assert.equal(hasExplicitConfirmation(message), true, message);
  }
});

test("отказ с отрицанием отменяет выбранный вариант", () => {
  for (const message of ["Не согласен", "не верно", "не устраивает"]) {
    assert.equal(isBookingCancellation(message), true, message);
  }
});

async function chooseFirstSlot(conversationId: string) {
  const send = (message: string) =>
    processPatientMessage({
      clinicId: PRIMARY_CLINIC_ID,
      conversationId,
      patientName: "Пациент",
      patientPhone: "+70000000000",
      message,
    });
  const offer = await send("Можно записаться на консультацию?");
  assert.ok(offer.slots?.length);
  const card = await send("1");
  assert.match(card.text, /Подтверждаете запись/);
  return send;
}

for (const refusal of ["Не согласен", "не верно", "не ок"]) {
  test(`«${refusal}» после карточки не создаёт запись`, async () => {
    const before = (await dentalRepository.listAppointments(PRIMARY_CLINIC_ID)).length;
    const send = await chooseFirstSlot(`test_refusal_${refusal}`);

    const reply = await send(refusal);
    assert.doesNotMatch(reply.text, /Запись подтверждена/);
    assert.match(reply.text, /не выбираю/);
    assert.equal((await dentalRepository.listAppointments(PRIMARY_CLINIC_ID)).length, before);

    // Выбор сброшен: позднее «да» не подтверждает отвергнутое время.
    const lateYes = await send("да");
    assert.doesNotMatch(lateYes.text, /Запись подтверждена/);
    assert.equal((await dentalRepository.listAppointments(PRIMARY_CLINIC_ID)).length, before);
  });
}

for (const hesitation of ["Давайте я подумаю", "ок, подумаю"]) {
  test(`«${hesitation}» после карточки не создаёт запись и оставляет варианты`, async () => {
    const before = (await dentalRepository.listAppointments(PRIMARY_CLINIC_ID)).length;
    const conversationId = `test_hesitation_${hesitation}`;
    const send = await chooseFirstSlot(conversationId);

    const reply = await send(hesitation);
    assert.doesNotMatch(reply.text, /Запись подтверждена/);
    assert.match(reply.text, /пока ничего не записываю/);
    assert.ok(reply.slots?.length, "варианты остаются перед глазами");
    assert.equal((await dentalRepository.listAppointments(PRIMARY_CLINIC_ID)).length, before);

    const draft = (await dentalRepository.getConversation(PRIMARY_CLINIC_ID, conversationId))
      ?.bookingDraft;
    assert.equal(draft?.selectedStartsAt, null);
  });
}

test("«да» после карточки по-прежнему создаёт запись", async () => {
  const before = (await dentalRepository.listAppointments(PRIMARY_CLINIC_ID)).length;
  const send = await chooseFirstSlot("test_plain_yes");

  const reply = await send("да");
  assert.match(reply.text, /Запись подтверждена/);
  assert.equal((await dentalRepository.listAppointments(PRIMARY_CLINIC_ID)).length, before + 1);
});
