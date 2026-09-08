import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { createSafeFallbackReply } from "@/lib/agent/safe-fallback";
import { processPatientMessage } from "@/lib/agent/process-message";
import { listAvailableSlots } from "@/lib/booking/slots";
import { dentalRepository } from "@/lib/data/repository";
import { PRIMARY_CLINIC_ID } from "@/lib/data/clinic";
import { installDemoClinic } from "./fixtures";

beforeEach(() => {
  installDemoClinic();
  delete process.env.OPENAI_API_KEY;
  delete process.env.AI_GATEWAY_API_KEY;
  delete process.env.VERCEL_OIDC_TOKEN;
});

test("агент не предлагает занятый интервал", async () => {
  const occupied = (await dentalRepository.listAppointments(PRIMARY_CLINIC_ID))[0];
  const slots = await listAvailableSlots(PRIMARY_CLINIC_ID, 60, 60);
  assert.equal(slots.some((slot) => slot.startsAt === occupied.startsAt), false);
});

test("репозиторий блокирует двойную запись", async () => {
  const occupied = (await dentalRepository.listAppointments(PRIMARY_CLINIC_ID))[0];
  await assert.rejects(
    () =>
      dentalRepository.createAppointment(PRIMARY_CLINIC_ID, {
        patientName: "Тест",
        patientPhone: "+70000000000",
        serviceId: "service_therapy",
        startsAt: occupied.startsAt,
        endsAt: occupied.endsAt,
        source: "simulator",
      }),
    /уже занято/,
  );
});

test("срочное сообщение передаётся человеку без медицинского совета", async () => {
  const reply = await processPatientMessage({
    clinicId: PRIMARY_CLINIC_ID,
    conversationId: "test_emergency",
    patientName: "Пациент",
    patientPhone: "+70000000000",
    message: "Сильно болит зуб и опухла щека, что делать?",
  });
  assert.equal(reply.handoff, true);
  assert.match(reply.text, /администратор/);
  assert.equal(
    (await dentalRepository.getConversation(PRIMARY_CLINIC_ID, "test_emergency"))?.status,
    "waiting_human",
  );
});

test("глобальная пауза запрещает действия агента до обработки записи", async () => {
  await dentalRepository.updateAgentSettings(PRIMARY_CLINIC_ID, { mode: "automatic" });
  const before = (await dentalRepository.listAppointments(PRIMARY_CLINIC_ID)).length;

  const reply = await processPatientMessage({
    clinicId: PRIMARY_CLINIC_ID,
    conversationId: "test_runtime_pause",
    patientName: "Пациент",
    patientPhone: "+70000000000",
    message: "Да, запишите меня на любое время",
    runtimeMode: "paused",
  });

  assert.equal(reply.handoff, true);
  assert.match(reply.text, /администратор/);
  assert.equal((await dentalRepository.listAppointments(PRIMARY_CLINIC_ID)).length, before);
});

test("повтор webhook возвращает связанный ответ и хранит статус доставки", async () => {
  const input = {
    clinicId: PRIMARY_CLINIC_ID,
    conversationId: "test_webhook_duplicate",
    patientName: "Пациент",
    patientPhone: "+70000000000",
    message: "Сколько стоит консультация?",
    externalId: "wamid.test-duplicate",
  };

  const first = await processPatientMessage(input);
  await processPatientMessage({
    ...input,
    message: "Какие услуги есть?",
    externalId: "wamid.test-newer",
  });
  const duplicate = await processPatientMessage(input);

  assert.equal(first.duplicate, undefined);
  assert.equal(duplicate.duplicate, true);
  assert.equal(duplicate.text, first.text);
  assert.equal(
    await dentalRepository.hasDeliveredExternalReply(PRIMARY_CLINIC_ID, input.externalId),
    false,
  );
  assert.equal(
    await dentalRepository.markExternalReplyDelivered(PRIMARY_CLINIC_ID, input.externalId),
    true,
  );
  assert.equal(
    await dentalRepository.hasDeliveredExternalReply(PRIMARY_CLINIC_ID, input.externalId),
    true,
  );
});

test("неактивная услуга возвращает только утверждённый контакт", async () => {
  const reply = await createSafeFallbackReply(PRIMARY_CLINIC_ID, "Вы ставите брекеты?");
  assert.equal(reply.handoff, false);
  assert.match(reply.text, /не оказываем/);
  assert.match(reply.text, /\+7 700 111 22 33/);
});

test("подтверждённый слот создаёт запись", async () => {
  const first = await processPatientMessage({
    clinicId: PRIMARY_CLINIC_ID,
    conversationId: "test_booking",
    patientName: "Пациент",
    patientPhone: "+70000000000",
    message: "Хочу записаться на лечение кариеса",
  });
  const slot = first.slots?.[0];
  assert.ok(slot);
  const second = await processPatientMessage({
    clinicId: PRIMARY_CLINIC_ID,
    conversationId: "test_booking",
    patientName: "Пациент",
    patientPhone: "+70000000000",
    message: `Да, запишите меня на ${slot.startsAt}`,
  });
  assert.match(second.text, /Запись подтверждена/);
  assert.equal(
    (await dentalRepository.listAppointments(PRIMARY_CLINIC_ID))
      .some((appointment) => appointment.startsAt === slot.startsAt),
    true,
  );
});
