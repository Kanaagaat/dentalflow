import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { prepareAgentSandbox } from "@/lib/agent/sandbox";
import { processPatientMessage } from "@/lib/agent/process-message";
import { dentalRepository } from "@/lib/data/repository";
import { PRIMARY_CLINIC_ID, SANDBOX_CLINIC_ID } from "@/lib/data/clinic";
import { listAvailableSlots } from "@/lib/booking/slots";
import { installDemoClinic } from "./fixtures";

beforeEach(() => {
  installDemoClinic();
  delete process.env.OPENAI_API_KEY;
  delete process.env.AI_GATEWAY_API_KEY;
});

test("песочница получает настоящие услуги и цены клиники", async () => {
  const summary = await prepareAgentSandbox(true);

  const real = await dentalRepository.listServices(PRIMARY_CLINIC_ID);
  const sandbox = await dentalRepository.listServices(SANDBOX_CLINIC_ID);

  assert.equal(sandbox.length, real.length);
  assert.equal(summary.services, real.filter((item) => item.isActive).length);

  const therapy = sandbox.find((item) => item.name === "Лечение кариеса");
  assert.ok(therapy, "услуга клиники должна быть видна агенту в проверке");
  assert.equal(therapy.priceFrom, 18_000);
  assert.equal(therapy.priceTo, 35_000);
});

test("запись, созданная во время проверки, не попадает в календарь клиники", async () => {
  // Это главное свойство страницы проверки: клиника пробует агента, а её
  // реальный календарь и список диалогов остаются нетронутыми.
  await prepareAgentSandbox(true);

  const appointmentsBefore = (await dentalRepository.listAppointments(PRIMARY_CLINIC_ID))
    .length;
  const conversationsBefore = (
    await dentalRepository.listConversations(PRIMARY_CLINIC_ID)
  ).length;

  const slots = await listAvailableSlots(SANDBOX_CLINIC_ID, 60, 3);
  assert.ok(slots.length > 0, "для проверки нужен свободный интервал");

  const conversationId = "sandbox_booking";
  await processPatientMessage({
    clinicId: SANDBOX_CLINIC_ID,
    conversationId,
    patientName: "Тестовый пациент",
    patientPhone: "+7 700 000 00 01",
    message: "Хочу записаться на лечение кариеса",
    runtimeMode: "automatic",
  });
  await processPatientMessage({
    clinicId: SANDBOX_CLINIC_ID,
    conversationId,
    patientName: "Тестовый пациент",
    patientPhone: "+7 700 000 00 01",
    message: "1",
    runtimeMode: "automatic",
  });
  await processPatientMessage({
    clinicId: SANDBOX_CLINIC_ID,
    conversationId,
    patientName: "Тестовый пациент",
    patientPhone: "+7 700 000 00 01",
    message: "да",
    runtimeMode: "automatic",
  });

  assert.equal(
    (await dentalRepository.listAppointments(SANDBOX_CLINIC_ID)).length,
    1,
    "запись должна появиться в песочнице",
  );
  assert.equal(
    (await dentalRepository.listAppointments(PRIMARY_CLINIC_ID)).length,
    appointmentsBefore,
    "календарь клиники должен остаться прежним",
  );
  assert.equal(
    (await dentalRepository.listConversations(PRIMARY_CLINIC_ID)).length,
    conversationsBefore,
    "список диалогов клиники должен остаться прежним",
  );
});

test("«Начать заново» стирает разговор, открытие страницы — нет", async () => {
  await prepareAgentSandbox(true);
  await dentalRepository.ensureConversation(
    SANDBOX_CLINIC_ID,
    "sandbox_keep",
    "Тестовый пациент",
    "+7 700 000 00 01",
  );

  // Открытие страницы: копия услуг обновляется, разговор остаётся. Иначе вторая
  // вкладка обрывала бы диалог, идущий в первой.
  await prepareAgentSandbox(false);
  assert.equal((await dentalRepository.listConversations(SANDBOX_CLINIC_ID)).length, 1);

  await prepareAgentSandbox(true);
  assert.equal((await dentalRepository.listConversations(SANDBOX_CLINIC_ID)).length, 0);
});

test("правка цены в админке сразу видна в проверке", async () => {
  await prepareAgentSandbox(true);

  const therapy = (await dentalRepository.listServices(PRIMARY_CLINIC_ID)).find(
    (item) => item.name === "Лечение кариеса",
  );
  assert.ok(therapy);
  await dentalRepository.updateService(PRIMARY_CLINIC_ID, therapy.id, {
    priceFrom: 25_000,
    priceTo: 40_000,
  });

  await prepareAgentSandbox(false);

  const copied = (await dentalRepository.listServices(SANDBOX_CLINIC_ID)).find(
    (item) => item.name === "Лечение кариеса",
  );
  assert.equal(copied?.priceFrom, 25_000);
  assert.equal(copied?.priceTo, 40_000);
});

test("услуга, удалённая из клиники, исчезает и из проверки", async () => {
  await prepareAgentSandbox(true);
  const before = (await dentalRepository.listServices(SANDBOX_CLINIC_ID)).length;
  assert.ok(before > 0);

  // Услуги пересобираются копией, а не дополняются: иначе агент продолжал бы
  // предлагать то, чего клиника уже не делает.
  globalThis.dentalFlowStore!.services = globalThis.dentalFlowStore!.services.filter(
    (item) => item.clinicId !== PRIMARY_CLINIC_ID,
  );
  await prepareAgentSandbox(false);

  assert.equal((await dentalRepository.listServices(SANDBOX_CLINIC_ID)).length, 0);
});

test("очистка рабочей клиники под видом песочницы запрещена", async () => {
  // Идентификатор приходит из запроса. Без этой проверки опечатка в нём стирает
  // все услуги, записи и переписки настоящей клиники.
  const clinic = await dentalRepository.getClinic(PRIMARY_CLINIC_ID);
  const settings = await dentalRepository.getAgentSettings(PRIMARY_CLINIC_ID);

  await assert.rejects(
    () =>
      dentalRepository.resetSandbox(PRIMARY_CLINIC_ID, clinic, settings, {
        clearActivity: true,
      }),
    /только для клиники-песочницы/,
  );

  assert.ok((await dentalRepository.listServices(PRIMARY_CLINIC_ID)).length > 0);
});

test("проверка не предлагает время, занятое в настоящем календаре", async () => {
  await prepareAgentSandbox(true);
  const [first] = await listAvailableSlots(SANDBOX_CLINIC_ID, 60, 1);
  assert.ok(first, "для проверки нужен свободный интервал");

  const [service] = await dentalRepository.listServices(PRIMARY_CLINIC_ID);
  // Приём добавлен в календарь уже после открытия проверки — песочницу заново
  // не готовили, а время всё равно должно считаться занятым.
  await dentalRepository.createAppointment(PRIMARY_CLINIC_ID, {
    patientName: "Настоящий пациент",
    patientPhone: "+7 700 555 11 22",
    serviceId: service.id,
    startsAt: first.startsAt,
    endsAt: first.endsAt,
    staffId: null,
    source: "admin",
  });

  const sandboxSlots = await listAvailableSlots(SANDBOX_CLINIC_ID, 60, 5);
  assert.equal(
    sandboxSlots.some((slot) => slot.startsAt === first.startsAt),
    false,
    "занятое время не должно предлагаться в проверке",
  );

  const reply = await processPatientMessage({
    clinicId: SANDBOX_CLINIC_ID,
    conversationId: "sandbox_busy",
    patientName: "Тестовый пациент",
    patientPhone: "+7 700 000 00 01",
    message: "Хочу записаться на лечение кариеса",
    runtimeMode: "automatic",
  });
  assert.equal(reply.slots?.some((slot) => slot.startsAt === first.startsAt), false);
  assert.equal(
    JSON.stringify(reply).includes("Настоящий пациент"),
    false,
    "данные настоящих пациентов в песочницу не попадают",
  );
});
