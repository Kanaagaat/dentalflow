import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { processPatientMessage } from "@/lib/agent/process-message";
import { formatPhone, isDialablePhone, phoneKey } from "@/lib/data/phone";
import { dentalRepository } from "@/lib/data/repository";
import { DEMO_CLINIC_ID } from "@/lib/data/seed";
import { listDashboardPatients } from "@/lib/dashboard-view";

beforeEach(() => {
  globalThis.dentalFlowStore = undefined;
  delete process.env.AI_GATEWAY_API_KEY;
  delete process.env.VERCEL_OIDC_TOKEN;
});

test("один номер в разных форматах — один пациент", () => {
  assert.equal(phoneKey("8 700 214 12 48"), phoneKey("+7 (700) 214-12-48"));
  assert.equal(phoneKey("7002141248"), "77002141248");
  assert.equal(formatPhone("87002141248"), "+7 700 214 12 48");
  assert.equal(isDialablePhone("+7 7** *** 12 48"), false);
  assert.equal(isDialablePhone("+7 700 214 12 48"), true);
});

test("владелец добавляет пациента вручную", () => {
  const created = dentalRepository.createPatient(DEMO_CLINIC_ID, {
    name: "  Асель Т.  ",
    phone: "8 707 111 22 33",
    birthDate: "1992-07-04",
    notes: "Пришла по рекомендации",
  });

  assert.equal(created.name, "Асель Т.");
  assert.equal(created.phone, "+7 707 111 22 33");
  assert.equal(created.source, "manual");
  assert.equal(
    dentalRepository.findPatientByPhone(DEMO_CLINIC_ID, "+77071112233")?.id,
    created.id,
  );
});

test("повторный телефон не создаёт второго пациента", () => {
  dentalRepository.createPatient(DEMO_CLINIC_ID, {
    name: "Асель Т.",
    phone: "+7 707 111 22 33",
  });
  assert.throws(
    () =>
      dentalRepository.createPatient(DEMO_CLINIC_ID, {
        name: "Асель Тулегенова",
        phone: "8 707 111 22 33",
      }),
    /уже есть/,
  );
});

test("пустое имя и нерабочий телефон не проходят", () => {
  assert.throws(
    () => dentalRepository.createPatient(DEMO_CLINIC_ID, { name: "  ", phone: "+77071112233" }),
    /имя/,
  );
  assert.throws(
    () => dentalRepository.createPatient(DEMO_CLINIC_ID, { name: "Тест", phone: "123" }),
    /телефон/,
  );
});

test("запись из WhatsApp сама заводит карточку пациента", async () => {
  const before = dentalRepository.listPatients(DEMO_CLINIC_ID).length;
  const first = await processPatientMessage({
    clinicId: DEMO_CLINIC_ID,
    conversationId: "test_patient_flow",
    patientName: "Новый пациент",
    patientPhone: "+7 708 555 44 33",
    message: "Хочу записаться на лечение кариеса",
  });
  const slot = first.slots?.[0];
  assert.ok(slot);
  await processPatientMessage({
    clinicId: DEMO_CLINIC_ID,
    conversationId: "test_patient_flow",
    patientName: "Новый пациент",
    patientPhone: "+7 708 555 44 33",
    message: `Да, запишите меня на ${slot.startsAt}`,
  });

  const patient = dentalRepository.findPatientByPhone(DEMO_CLINIC_ID, "+77085554433");
  assert.ok(patient);
  assert.equal(patient.name, "Новый пациент");
  assert.equal(patient.source, "whatsapp");
  assert.equal(dentalRepository.listPatients(DEMO_CLINIC_ID).length, before + 1);
});

test("замаскированный телефон не превращается в карточку", () => {
  const before = dentalRepository.listPatients(DEMO_CLINIC_ID).length;
  dentalRepository.ensureConversation(
    DEMO_CLINIC_ID,
    "test_masked",
    "Скрытый номер",
    "+7 7** *** 00 11",
  );
  assert.equal(dentalRepository.listPatients(DEMO_CLINIC_ID).length, before);
});

test("правка карточки: имя, телефон и заметка", () => {
  const created = dentalRepository.createPatient(DEMO_CLINIC_ID, {
    name: "Асель Т.",
    phone: "+7 707 111 22 33",
  });
  const updated = dentalRepository.updatePatient(DEMO_CLINIC_ID, created.id, {
    name: "Асель Тулегенова",
    phone: "8 707 999 88 77",
    notes: "Звонить после 18:00",
  });

  assert.equal(updated.name, "Асель Тулегенова");
  assert.equal(updated.phone, "+7 707 999 88 77");
  assert.equal(updated.notes, "Звонить после 18:00");
  assert.equal(dentalRepository.findPatientByPhone(DEMO_CLINIC_ID, "+77071112233"), undefined);
});

test("карточку нельзя перевести на чужой телефон", () => {
  const first = dentalRepository.createPatient(DEMO_CLINIC_ID, {
    name: "Асель",
    phone: "+7 707 111 22 33",
  });
  dentalRepository.createPatient(DEMO_CLINIC_ID, {
    name: "Бекзат",
    phone: "+7 707 222 33 44",
  });
  assert.throws(
    () =>
      dentalRepository.updatePatient(DEMO_CLINIC_ID, first.id, {
        phone: "+7 707 222 33 44",
      }),
    /уже есть/,
  );
});

test("удаление карточки не трогает записи", () => {
  const appointments = dentalRepository.listAppointments(DEMO_CLINIC_ID).length;
  const patient = dentalRepository.listPatients(DEMO_CLINIC_ID)[0];
  assert.ok(patient);
  assert.equal(dentalRepository.deletePatient(DEMO_CLINIC_ID, patient.id), true);
  assert.equal(dentalRepository.getPatient(DEMO_CLINIC_ID, patient.id), undefined);
  assert.equal(dentalRepository.listAppointments(DEMO_CLINIC_ID).length, appointments);
  assert.equal(dentalRepository.deletePatient(DEMO_CLINIC_ID, patient.id), false);
});

test("в списке админки видно записи и диалог пациента", () => {
  const appointment = dentalRepository.listAppointments(DEMO_CLINIC_ID)[0];
  const patients = listDashboardPatients();
  const withAppointment = patients.find(
    (item) => item.phone === formatPhone(appointment.patientPhone),
  );

  assert.ok(withAppointment);
  assert.ok(withAppointment.appointmentsCount >= 1);
  assert.ok(withAppointment.nextVisitAt);
  assert.match(withAppointment.phoneHref, /^tel:\+7\d{10}$/);

  const fromChat = patients.find((item) => item.conversationId !== null);
  assert.ok(fromChat, "пациент из диалога должен быть связан с перепиской");
});
