import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { after, before, describe, test } from "node:test";
import { resolve } from "node:path";
import { PostgresDentalRepository } from "@/lib/data/postgres-repository";
import { MemoryDentalRepository, } from "@/lib/data/memory-repository";
import { emptyClinicData } from "@/lib/data/defaults";
import { hasDatabase, pool, query } from "@/lib/db/client";
import { clearFailures, isThrottled, registerFailure } from "@/lib/auth/throttle";
import { runClinicReminderSweep, SWEEP_LOCK_KEY } from "@/lib/reminders/service";
import type { DentalRepository } from "@/lib/data/repository-contract";

/**
 * Проверка Postgres-реализации на живой базе.
 *
 * Пропускается, когда `DATABASE_URL` не задан, — обычный прогон тестов не должен
 * требовать сервера. Как только строка подключения появляется, тест выполняет
 * один и тот же сценарий на Postgres и на реализации в памяти и сравнивает
 * результат: контракт объявлен один, и поведение обязано совпадать. Именно здесь
 * ловятся расхождения, которые проверка типов увидеть не может — часовые пояса
 * в `date`, `null` против отсутствующего поля, порядок сортировки.
 *
 * Работает в отдельной клинике со случайным идентификатором и удаляет её за
 * собой, поэтому запуск на рабочей базе не трогает настоящие данные.
 */

const CLINIC = `clinic_test_${randomUUID()}`;

// В CI пропуск означал бы, что тесты Postgres снова не выполнялись, а проверка
// при этом зелёная.
if (process.env.REQUIRE_DATABASE === "1" && !hasDatabase()) {
  throw new Error("REQUIRE_DATABASE=1, но DATABASE_URL не задан");
}

describe("Postgres-репозиторий", { skip: hasDatabase() ? false : "DATABASE_URL не задан" }, () => {
  const postgres: DentalRepository = new PostgresDentalRepository();

  before(async () => {
    const schema = readFileSync(resolve(process.cwd(), "database/schema.sql"), "utf8");
    await query(schema);
    await query(
      `insert into clinics (id, name, timezone, currency, phone, address)
       values ($1, 'Тестовая клиника', 'Asia/Almaty', 'KZT', '', '')
       on conflict (id) do nothing`,
      [CLINIC],
    );
    await query(
      `insert into clinic_settings (clinic_id, mode, language, tone, greeting, emergency_text)
       values ($1, 'draft', 'ru_kk', 'warm', 'Здравствуйте', 'Передаю администратору')
       on conflict (clinic_id) do nothing`,
      [CLINIC],
    );
  });

  after(async () => {
    // Каскад по внешним ключам уносит услуги, диалоги, сообщения и записи.
    await query(`delete from clinics where id = $1`, [CLINIC]);
    await pool().end();
  });

  test("схема применяется и клиника читается", async () => {
    const clinic = await postgres.getClinic(CLINIC);
    assert.equal(clinic.name, "Тестовая клиника");
    assert.equal(clinic.timezone, "Asia/Almaty");
  });

  test("услуга сохраняется вместе с синонимами и направлением", async () => {
    await postgres.upsertService(CLINIC, {
      id: "service_test",
      clinicId: CLINIC,
      name: "Лечение кариеса",
      aliases: ["кариес", "тіс емдеу"],
      description: "Описание",
      agentNotes: "Внутренняя заметка",
      priceType: "range",
      priceFrom: 18_000,
      priceTo: 35_000,
      durationMinutes: 60,
      isActive: true,
      referral: null,
    });

    const [service] = await postgres.listServices(CLINIC);
    assert.equal(service.name, "Лечение кариеса");
    assert.deepEqual(service.aliases, ["кариес", "тіс емдеу"]);
    assert.equal(service.priceFrom, 18_000);
    assert.equal(service.agentNotes, "Внутренняя заметка");
  });

  test("услуга сотрудника сохраняется с clinic_id", async () => {
    await postgres.upsertService(CLINIC, {
      id: "service_staff_test",
      clinicId: CLINIC,
      name: "Осмотр сотрудника",
      aliases: [],
      description: "",
      agentNotes: "",
      priceType: "fixed",
      priceFrom: 7_000,
      priceTo: null,
      durationMinutes: 30,
      isActive: true,
      referral: null,
    });

    const saved = await postgres.upsertStaff(CLINIC, {
      id: "staff_test",
      clinicId: CLINIC,
      firstName: "Тест",
      lastName: "Врач",
      specialty: "Терапевт",
      isActive: true,
      scheduleMode: "clinic",
      schedule: [],
      services: [
        {
          serviceId: "service_staff_test",
          priceType: null,
          priceFrom: null,
          priceTo: null,
          durationMinutes: null,
        },
      ],
      createdAt: new Date().toISOString(),
    });

    assert.equal(saved.services[0]?.serviceId, "service_staff_test");
  });

  test("время работы возвращается без секунд", async () => {
    await postgres.upsertAvailabilityByDay(CLINIC, {
      id: "availability_test_1",
      clinicId: CLINIC,
      dayOfWeek: 1,
      enabled: true,
      startTime: "09:00",
      endTime: "18:00",
      breakStart: "13:00",
      breakEnd: "14:00",
      slotMinutes: 60,
    });

    const [rule] = await postgres.listAvailability(CLINIC);
    // Postgres хранит `time` с секундами; домен ожидает «09:00».
    assert.equal(rule.startTime, "09:00");
    assert.equal(rule.breakEnd, "14:00");
  });

  test("даты отпуска не съезжают на сутки из-за часового пояса", async () => {
    // `date` приезжает из pg объектом Date в зоне процесса. Без приведения к
    // тексту отпуск, начатый 1 августа, читался бы как 31 июля.
    const created = await postgres.addAvailabilityException(CLINIC, {
      type: "vacation",
      startDate: "2030-08-01",
      endDate: "2030-08-14",
      startTime: null,
      endTime: null,
      reason: "Отпуск",
    });

    const [stored] = await postgres.listAvailabilityExceptions(CLINIC);
    assert.equal(stored.id, created.id);
    assert.equal(stored.startDate, "2030-08-01");
    assert.equal(stored.endDate, "2030-08-14");
  });

  test("база не даёт создать пересекающиеся подтверждённые записи", async () => {
    const base = {
      patientName: "Пациент",
      patientPhone: "+77000000000",
      serviceId: "service_test",
      source: "whatsapp" as const,
      notes: null,
      reminderSentAt: null,
    };

    await postgres.createAppointment(CLINIC, {
      ...base,
      startsAt: "2030-09-01T05:00:00.000Z",
      endsAt: "2030-09-01T06:00:00.000Z",
    });

    await assert.rejects(
      () =>
        postgres.createAppointment(CLINIC, {
          ...base,
          startsAt: "2030-09-01T05:30:00.000Z",
          endsAt: "2030-09-01T06:30:00.000Z",
        }),
      /уже занято/,
    );
  });

  test("заметку к записи можно стереть, а не только заменить", async () => {
    const [appointment] = await postgres.listAppointments(CLINIC);
    await postgres.updateAppointment(CLINIC, appointment.id, { notes: "Уточнить жалобу" });
    assert.equal(
      (await postgres.listAppointments(CLINIC))[0].notes,
      "Уточнить жалобу",
    );

    await postgres.updateAppointment(CLINIC, appointment.id, { notes: null });
    assert.equal((await postgres.listAppointments(CLINIC))[0].notes, null);
  });

  test("сообщение двигает диалог наверх и считает непрочитанные", async () => {
    await postgres.ensureConversation(CLINIC, "wa_77000000000", "Пациент", "+7 700 000 00 00");
    await postgres.addMessage(CLINIC, "wa_77000000000", {
      role: "patient",
      body: "Здравствуйте",
      externalId: "wamid.test.1",
    });
    const reply = await postgres.addMessage(CLINIC, "wa_77000000000", {
      role: "agent",
      body: "Здравствуйте! Чем помочь?",
      replyToExternalId: "wamid.test.1",
    });

    const conversation = await postgres.getConversation(CLINIC, "wa_77000000000");
    assert.equal(conversation?.unreadCount, 1);
    assert.equal(conversation?.messages.length, 2);
    // Порядок сообщений — по времени создания, а не по случайному id.
    assert.equal(conversation?.messages[0].body, "Здравствуйте");

    assert.equal(await postgres.hasExternalMessage(CLINIC, "wamid.test.1"), true);
    assert.equal(
      (await postgres.findReplyMessage(CLINIC, "wamid.test.1"))?.id,
      reply.id,
    );
  });

  test("повторная обработка того же сообщения Meta отбивается базой", async () => {
    await assert.rejects(() =>
      postgres.addMessage(CLINIC, "wa_77000000000", {
        role: "patient",
        body: "Тот же вебхук ещё раз",
        externalId: "wamid.test.1",
      }),
    );
  });

  test("статус доставки и черновик записи переживают перечитывание", async () => {
    const conversation = await postgres.getConversation(CLINIC, "wa_77000000000");
    const agentMessage = conversation?.messages.find((item) => item.role === "agent");
    assert.ok(agentMessage);

    await postgres.setMessageDelivery(CLINIC, "wa_77000000000", agentMessage.id, {
      status: "failed",
      error: "Meta отклонила отправку",
    });

    await postgres.setBookingDraft(CLINIC, "wa_77000000000", {
      serviceId: "service_test",
      offeredSlots: [
        { startsAt: "2030-09-02T05:00:00.000Z", endsAt: "2030-09-02T06:00:00.000Z", label: "пн, 2 сен, 10:00" },
      ],
      selectedStartsAt: null,
    });

    const reloaded = await postgres.getConversation(CLINIC, "wa_77000000000");
    const stored = reloaded?.messages.find((item) => item.id === agentMessage.id);
    assert.equal(stored?.deliveryStatus, "failed");
    assert.equal(stored?.deliveryError, "Meta отклонила отправку");
    assert.equal(reloaded?.bookingDraft?.offeredSlots.length, 1);
    assert.equal(reloaded?.bookingDraft?.serviceId, "service_test");
  });

  test("передача человеку и возврат агенту меняют статус", async () => {
    await postgres.markHandoff(CLINIC, "wa_77000000000", "Сообщение о сильной боли");
    assert.equal(
      (await postgres.getConversation(CLINIC, "wa_77000000000"))?.status,
      "waiting_human",
    );

    const taken = await postgres.takeConversation(CLINIC, "wa_77000000000");
    assert.equal(taken.status, "human_active");
    // Взятие диалога обнуляет счётчик непрочитанных.
    assert.equal(taken.unreadCount, 0);

    const released = await postgres.releaseConversation(CLINIC, "wa_77000000000");
    assert.equal(released.status, "agent_active");
    assert.equal(released.handoffReason, null);
  });

  test("передача человеку не отнимает диалог у сотрудника", async () => {
    await postgres.takeConversation(CLINIC, "wa_77000000000");
    await postgres.markHandoff(CLINIC, "wa_77000000000", "Ответ не доставлен");

    const conversation = await postgres.getConversation(CLINIC, "wa_77000000000");
    assert.equal(conversation?.status, "human_active");
    assert.equal(conversation?.handoffReason, "Ответ не доставлен");

    await postgres.releaseConversation(CLINIC, "wa_77000000000");
  });

  test("настройки агента сохраняются и читаются одинаково с памятью", async () => {
    const memory = new MemoryDentalRepository();
    const data = emptyClinicData();
    data.clinics[0].id = CLINIC;
    data.agentSettings[0].clinicId = CLINIC;
    globalThis.dentalFlowStore = data;

    for (const repository of [postgres, memory] as DentalRepository[]) {
      const saved = await repository.updateAgentSettings(CLINIC, {
        mode: "automatic",
        reminderLeadHours: 1,
      });
      assert.equal(saved.mode, "automatic");
      assert.equal(saved.reminderLeadHours, 1);
      assert.equal(saved.clinicId, CLINIC);
    }
  });

  test("чужая клиника не видит данные этой", async () => {
    // Изоляцию обеспечивает clinic_id в каждом запросе; проверяем, что он
    // действительно попадает в where, а не только в комментарий.
    assert.equal((await postgres.listServices("clinic_чужая")).length, 0);
    assert.equal((await postgres.listConversations("clinic_чужая")).length, 0);
    assert.equal(
      await postgres.getConversation("clinic_чужая", "wa_77000000000"),
      undefined,
    );
  });

  test("будильник не шлёт, пока замок рассылки держит другой проход", async () => {
    assert.equal((await runClinicReminderSweep(CLINIC)).ran, true);

    const holder = await pool().connect();
    try {
      await holder.query("begin");
      await holder.query("select pg_advisory_xact_lock($1)", [SWEEP_LOCK_KEY]);
      assert.equal((await runClinicReminderSweep(CLINIC)).ran, false);
    } finally {
      await holder.query("rollback");
      holder.release();
    }
    assert.equal((await runClinicReminderSweep(CLINIC)).ran, true);
  });

  test("счётчик входов в базе: десять ошибок закрывают вход, окно истекает", async () => {
    const key = `login_test_${randomUUID()}`;
    try {
      for (let attempt = 0; attempt < 9; attempt += 1) await registerFailure(key);
      assert.equal(await isThrottled(key), false);
      await registerFailure(key);
      assert.equal(await isThrottled(key), true);

      // Серия старше 15 минут не считается, а следующая ошибка начинает новую.
      await query(
        `update login_attempts set first_at = now() - interval '16 minutes' where key = $1`,
        [key],
      );
      assert.equal(await isThrottled(key), false);
      await registerFailure(key);
      const [row] = await query<{ failures: number }>(
        `select failures from login_attempts where key = $1`,
        [key],
      );
      assert.equal(row.failures, 1);

      await clearFailures(key);
      assert.equal(
        (await query(`select 1 from login_attempts where key = $1`, [key])).length,
        0,
      );
    } finally {
      await query(`delete from login_attempts where key = $1`, [key]);
    }
  });
});
