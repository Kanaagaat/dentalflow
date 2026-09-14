/**
 * Картотека пациентов.
 *
 * Главное отличие от остальных разделов админки: список — не таблица, а
 * объединение. Человек попадает в него сразу, как только записался или написал
 * в WhatsApp, и строка в картотеке появляется только тогда, когда владелец
 * впервые правит карточку. Тесты проверяют именно это: что один номер в любом
 * написании остаётся одним человеком, что замаскированный номер карточку не
 * создаёт и что правка собранной карточки её материализует.
 */

import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { processPatientMessage } from "@/lib/agent/process-message";
import { formatPhone, isDialablePhone, phoneKey } from "@/lib/data/phone";
import { dentalRepository } from "@/lib/data/repository";
import { PRIMARY_CLINIC_ID } from "@/lib/data/clinic";
import {
  ensureStoredPatient,
  isDerivedPatientId,
  listDashboardPatients,
} from "@/lib/dashboard-view";
import { birthDateProblem, latestBirthDateKey } from "@/lib/data/birth-date";
import { patientInputError, patientPatchSchema } from "@/app/api/dashboard/_schemas";
import { installDemoClinic } from "./fixtures";

beforeEach(() => {
  installDemoClinic();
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

test("владелец добавляет пациента вручную", async () => {
  const created = await dentalRepository.createPatient(PRIMARY_CLINIC_ID, {
    name: "  Асель Т.  ",
    phone: "8 707 111 22 33",
    birthDate: "1992-07-04",
    notes: "Пришла по рекомендации",
  });

  assert.equal(created.name, "Асель Т.");
  assert.equal(created.phone, "+7 707 111 22 33");
  assert.equal(created.source, "manual");
  assert.equal(
    (await dentalRepository.findPatientByPhone(PRIMARY_CLINIC_ID, "+77071112233"))?.id,
    created.id,
  );
});

test("повторный телефон не создаёт второго пациента", async () => {
  await dentalRepository.createPatient(PRIMARY_CLINIC_ID, {
    name: "Асель Т.",
    phone: "+7 707 111 22 33",
  });
  await assert.rejects(
    dentalRepository.createPatient(PRIMARY_CLINIC_ID, {
      name: "Асель Тулегенова",
      phone: "8 707 111 22 33",
    }),
    /уже есть/,
  );
});

test("пустое имя и нерабочий телефон не проходят", async () => {
  await assert.rejects(
    dentalRepository.createPatient(PRIMARY_CLINIC_ID, {
      name: "Тест",
      phone: "123",
    }),
    /телефон/,
  );
  const created = await dentalRepository.createPatient(PRIMARY_CLINIC_ID, {
    name: "Тест",
    phone: "+7 707 111 22 33",
  });
  await assert.rejects(
    dentalRepository.updatePatient(PRIMARY_CLINIC_ID, created.id, { name: "   " }),
    /Имя/,
  );
});

test("правка карточки: имя, телефон и заметка", async () => {
  const created = await dentalRepository.createPatient(PRIMARY_CLINIC_ID, {
    name: "Асель Т.",
    phone: "+7 707 111 22 33",
  });
  const updated = await dentalRepository.updatePatient(PRIMARY_CLINIC_ID, created.id, {
    name: "Асель Тулегенова",
    phone: "8 707 999 88 77",
    notes: "Звонить после 18:00",
  });

  assert.equal(updated.name, "Асель Тулегенова");
  assert.equal(updated.phone, "+7 707 999 88 77");
  assert.equal(updated.notes, "Звонить после 18:00");
  assert.equal(
    await dentalRepository.findPatientByPhone(PRIMARY_CLINIC_ID, "+77071112233"),
    null,
  );
});

test("карточку нельзя перевести на чужой телефон", async () => {
  const first = await dentalRepository.createPatient(PRIMARY_CLINIC_ID, {
    name: "Асель",
    phone: "+7 707 111 22 33",
  });
  await dentalRepository.createPatient(PRIMARY_CLINIC_ID, {
    name: "Бекзат",
    phone: "+7 707 222 33 44",
  });
  await assert.rejects(
    dentalRepository.updatePatient(PRIMARY_CLINIC_ID, first.id, {
      phone: "+7 707 222 33 44",
    }),
    /уже есть/,
  );
});

test("удаление карточки не трогает записи", async () => {
  const before = (await dentalRepository.listAppointments(PRIMARY_CLINIC_ID)).length;
  const patient = await dentalRepository.createPatient(PRIMARY_CLINIC_ID, {
    name: "Асель",
    phone: "+7 707 111 22 33",
  });

  assert.equal(await dentalRepository.deletePatient(PRIMARY_CLINIC_ID, patient.id), true);
  assert.equal(await dentalRepository.getPatient(PRIMARY_CLINIC_ID, patient.id), null);
  assert.equal(
    (await dentalRepository.listAppointments(PRIMARY_CLINIC_ID)).length,
    before,
  );
  // Повторное удаление — не ошибка сервера, а «нечего удалять».
  assert.equal(await dentalRepository.deletePatient(PRIMARY_CLINIC_ID, patient.id), false);
});

test("замаскированный телефон не превращается в карточку", async () => {
  await dentalRepository.ensureConversation(
    PRIMARY_CLINIC_ID,
    "test_masked",
    "Скрытый номер",
    "+7 7** *** 00 11",
  );
  const patients = await listDashboardPatients(PRIMARY_CLINIC_ID);
  assert.equal(
    patients.some((item) => item.name === "Скрытый номер"),
    false,
  );
});

test("запись из WhatsApp появляется в картотеке сама", async () => {
  const first = await processPatientMessage({
    clinicId: PRIMARY_CLINIC_ID,
    conversationId: "wa_77085554433",
    patientName: "Новый пациент",
    patientPhone: "77085554433",
    message: "Хочу записаться на лечение кариеса",
  });
  const slot = first.slots?.[0];
  assert.ok(slot, "агент должен предложить время");
  await processPatientMessage({
    clinicId: PRIMARY_CLINIC_ID,
    conversationId: "wa_77085554433",
    patientName: "Новый пациент",
    patientPhone: "77085554433",
    message: `Да, запишите меня на ${slot.startsAt}`,
  });

  const card = (await listDashboardPatients(PRIMARY_CLINIC_ID)).find(
    (item) => item.phone === "+7 708 555 44 33",
  );
  assert.ok(card, "пациент из WhatsApp должен быть в картотеке");
  assert.equal(card.source, "whatsapp");
  assert.equal(card.derived, true, "строки в картотеке ещё нет, карточка собрана");
  assert.equal(card.appointmentsCount, 1);
  assert.ok(card.nextVisitAt, "ближайший приём должен быть виден");
  assert.equal(card.conversationId, "wa_77085554433");
  assert.match(card.phoneHref, /^tel:\+7\d{10}$/);
});

test("первая правка собранной карточки создаёт её в картотеке", async () => {
  await dentalRepository.ensureConversation(
    PRIMARY_CLINIC_ID,
    "wa_77071112233",
    "Асель",
    "77071112233",
  );

  const card = (await listDashboardPatients(PRIMARY_CLINIC_ID)).find(
    (item) => item.phone === "+7 707 111 22 33",
  );
  assert.ok(card);
  assert.equal(isDerivedPatientId(card.id), true);
  assert.equal((await dentalRepository.listPatients(PRIMARY_CLINIC_ID)).length, 0);

  const stored = await ensureStoredPatient(PRIMARY_CLINIC_ID, card.id);
  assert.ok(stored);
  assert.equal(stored.name, "Асель");
  assert.equal(stored.source, "whatsapp");
  assert.equal((await dentalRepository.listPatients(PRIMARY_CLINIC_ID)).length, 1);

  await dentalRepository.updatePatient(PRIMARY_CLINIC_ID, stored.id, {
    notes: "Звонить после 18:00",
  });
  const after = (await listDashboardPatients(PRIMARY_CLINIC_ID)).find(
    (item) => item.phone === "+7 707 111 22 33",
  );
  assert.equal(after?.notes, "Звонить после 18:00");
  assert.equal(after?.derived, false, "карточка больше не собрана, а сохранена");
  assert.equal(
    (await listDashboardPatients(PRIMARY_CLINIC_ID)).filter(
      (item) => item.phone === "+7 707 111 22 33",
    ).length,
    1,
    "человек не должен раздвоиться после материализации",
  );
});

test("картотека одной клиники не видна другой", async () => {
  await dentalRepository.createPatient(PRIMARY_CLINIC_ID, {
    name: "Асель",
    phone: "+7 707 111 22 33",
  });
  assert.equal((await dentalRepository.listPatients("clinic_other")).length, 0);
  assert.equal(
    await dentalRepository.findPatientByPhone("clinic_other", "+7 707 111 22 33"),
    null,
  );
});

test("дата рождения в будущем и несуществующая дата не сохраняются", async () => {
  const now = new Date("2026-09-14T08:00:00Z");
  assert.equal(birthDateProblem("2030-01-01", "2026-09-14"), "Дата рождения не может быть в будущем");
  assert.equal(birthDateProblem("2026-02-30", "2026-09-14"), "Такой даты рождения не существует");
  assert.equal(birthDateProblem("1850-05-01", "2026-09-14"), "Проверьте год рождения");
  assert.equal(birthDateProblem("2026-09-14", "2026-09-14"), null);
  // Сервер не знает пояс администратора: сегодняшняя дата где-то на Земле
  // проходит, послезавтрашняя — нет.
  assert.equal(latestBirthDateKey(now), "2026-09-14");
  assert.equal(latestBirthDateKey(new Date("2026-09-14T12:00:00Z")), "2026-09-15");

  await assert.rejects(
    dentalRepository.createPatient(PRIMARY_CLINIC_ID, {
      name: "Асель",
      phone: "+7 707 111 22 33",
      birthDate: "2030-01-01",
    }),
    /в будущем/,
  );
  const created = await dentalRepository.createPatient(PRIMARY_CLINIC_ID, {
    name: "Асель",
    phone: "+7 707 111 22 33",
    birthDate: "1992-07-04",
  });
  await assert.rejects(
    dentalRepository.updatePatient(PRIMARY_CLINIC_ID, created.id, {
      name: "Асель Т.",
      birthDate: "2031-02-03",
    }),
    /в будущем/,
  );
  const stored = await dentalRepository.getPatient(PRIMARY_CLINIC_ID, created.id);
  assert.equal(stored?.birthDate, "1992-07-04");
  assert.equal(stored?.name, "Асель", "отказ не должен сохранить карточку наполовину");
});

test("схема API называет причину отказа по дате рождения", () => {
  const parsed = patientPatchSchema.safeParse({ birthDate: "2030-01-01" });
  assert.equal(parsed.success, false);
  assert.equal(
    patientInputError(parsed.error!, "Проверьте данные пациента."),
    "Дата рождения не может быть в будущем.",
  );
  assert.equal(patientPatchSchema.safeParse({ birthDate: null }).success, true);
});

test("исправленный телефон уводит записи вместе с карточкой", async () => {
  const [service] = await dentalRepository.listServices(PRIMARY_CLINIC_ID);
  const startsAt = new Date(Date.now() + 3 * 24 * 60 * 60_000);
  startsAt.setUTCMinutes(0, 0, 0);
  await dentalRepository.createAppointment(PRIMARY_CLINIC_ID, {
    patientName: "Асель",
    patientPhone: "8 700 000 00 01",
    serviceId: service.id,
    startsAt: startsAt.toISOString(),
    endsAt: new Date(startsAt.getTime() + 30 * 60_000).toISOString(),
    staffId: null,
    source: "admin",
  });

  const card = (await listDashboardPatients(PRIMARY_CLINIC_ID)).find(
    (item) => item.phone === "+7 700 000 00 01",
  );
  assert.ok(card);
  assert.equal(card.appointmentsCount, 1);

  const stored = await ensureStoredPatient(PRIMARY_CLINIC_ID, card.id);
  assert.ok(stored);
  await dentalRepository.updatePatient(PRIMARY_CLINIC_ID, stored.id, {
    phone: "+7 700 000 00 02",
    notes: "Номер исправлен",
  });

  const after = await listDashboardPatients(PRIMARY_CLINIC_ID);
  assert.equal(
    after.filter((item) => item.phone === "+7 700 000 00 01").length,
    0,
    "старый номер не должен остаться отдельным пациентом",
  );
  const moved = after.find((item) => item.phone === "+7 700 000 00 02");
  assert.equal(moved?.appointmentsCount, 1, "запись должна остаться в карточке");
  assert.equal(moved?.notes, "Номер исправлен");
  assert.equal(moved?.derived, false);

  // Вернуть номер обратно — тоже одна карточка, а не две.
  await dentalRepository.updatePatient(PRIMARY_CLINIC_ID, stored.id, {
    phone: "+7 700 000 00 01",
  });
  const back = await listDashboardPatients(PRIMARY_CLINIC_ID);
  assert.equal(back.filter((item) => item.phone.startsWith("+7 700 000 00 0")).length, 1);
  assert.equal(
    back.find((item) => item.phone === "+7 700 000 00 01")?.appointmentsCount,
    1,
  );
});

test("смена номера не трогает записи других пациентов", async () => {
  const [service] = await dentalRepository.listServices(PRIMARY_CLINIC_ID);
  const base = Date.now() + 5 * 24 * 60 * 60_000;
  const slot = (offsetHours: number) => ({
    startsAt: new Date(base + offsetHours * 60 * 60_000).toISOString(),
    endsAt: new Date(base + offsetHours * 60 * 60_000 + 30 * 60_000).toISOString(),
  });
  await dentalRepository.createAppointment(PRIMARY_CLINIC_ID, {
    patientName: "Бекзат",
    patientPhone: "+7 707 222 33 44",
    serviceId: service.id,
    ...slot(0),
    staffId: null,
    source: "admin",
  });
  const patient = await dentalRepository.createPatient(PRIMARY_CLINIC_ID, {
    name: "Асель",
    phone: "+7 707 111 22 33",
  });
  await dentalRepository.updatePatient(PRIMARY_CLINIC_ID, patient.id, {
    phone: "+7 707 999 88 77",
  });
  const phones = (await dentalRepository.listAppointments(PRIMARY_CLINIC_ID)).map(
    (item) => item.patientPhone,
  );
  assert.ok(phones.includes("+7 707 222 33 44"));
  assert.ok(!phones.includes("+7 707 999 88 77"));
});
