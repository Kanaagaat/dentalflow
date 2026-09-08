import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import {
  getDashboardSchedule,
  getDashboardSettings,
  listDashboardServices,
  saveDashboardException,
  saveDashboardSchedule,
  saveDashboardService,
  saveDashboardSettings,
} from "@/lib/dashboard-catalog";
import { dentalRepository } from "@/lib/data/repository";
import { PRIMARY_CLINIC_ID } from "@/lib/data/clinic";
import { installDemoClinic } from "./fixtures";

beforeEach(() => {
  installDemoClinic();
});

test("цена, сохранённая в админке, применяется к ответам агента", async () => {
  const created = await saveDashboardService(PRIMARY_CLINIC_ID, {
    name: "Лечение кариеса",
    description: "Утверждённое описание",
    agentNotes: "Не обещать окончательную стоимость до осмотра.",
    isActive: true,
    price: {
      type: "fixed",
      amount: 21_000,
      minAmount: null,
      maxAmount: null,
      currency: "KZT",
    },
    durationMinutes: 60,
    referral: null,
  });

  const service = (await dentalRepository.listServices(PRIMARY_CLINIC_ID)).find(
    (item) => item.id === created.id,
  );
  assert.equal(service?.priceType, "fixed");
  assert.equal(service?.priceFrom, 21_000);
  assert.equal(service?.agentNotes, "Не обещать окончательную стоимость до осмотра.");
});

test("правка услуги не стирает синонимы, по которым агент её узнаёт", async () => {
  // Синонимов нет в форме админки. Если сохранение затрёт их пустым списком,
  // агент перестанет понимать «тісім құрттап кеткен» и уйдёт в передачу человеку.
  const before = (await dentalRepository.listServices(PRIMARY_CLINIC_ID)).find(
    (item) => item.id === "service_therapy",
  );
  assert.ok(before && before.aliases.length > 1);

  const dashboardService = (await listDashboardServices(PRIMARY_CLINIC_ID)).find(
    (item) => item.id === "service_therapy",
  );
  assert.ok(dashboardService);

  await saveDashboardService(PRIMARY_CLINIC_ID, { ...dashboardService, name: "Лечение кариеса и пульпита" },
    "service_therapy",
  );

  const after = (await dentalRepository.listServices(PRIMARY_CLINIC_ID)).find(
    (item) => item.id === "service_therapy",
  );
  assert.deepEqual(after?.aliases, before.aliases);
  assert.equal(after?.name, "Лечение кариеса и пульпита");
});

test("рабочий интервал из админки применяется к расчёту слотов", async () => {
  await saveDashboardSchedule(PRIMARY_CLINIC_ID, [
    {
      weekday: 1,
      isWorkingDay: true,
      intervals: [{ start: "10:00", end: "16:00" }],
      breaks: [{ start: "12:00", end: "13:00" }],
    },
  ]);

  const monday = (await dentalRepository.listAvailability(PRIMARY_CLINIC_ID)).find(
    (item) => item.dayOfWeek === 1,
  );
  assert.equal(monday?.startTime, "10:00");
  assert.equal(monday?.endTime, "16:00");
  assert.equal(monday?.breakStart, "12:00");
});

test("воскресенье админки (7) попадает в нулевой день ядра", async () => {
  // Админка нумерует дни по ISO, ядро — как JavaScript. Ошибка в этом переводе
  // открывает клинику в неверный день недели.
  await saveDashboardSchedule(PRIMARY_CLINIC_ID, [
    {
      weekday: 7,
      isWorkingDay: true,
      intervals: [{ start: "11:00", end: "15:00" }],
      breaks: [],
    },
  ]);

  const sunday = (await dentalRepository.listAvailability(PRIMARY_CLINIC_ID)).find(
    (item) => item.dayOfWeek === 0,
  );
  assert.equal(sunday?.startTime, "11:00");

  const schedule = await getDashboardSchedule(PRIMARY_CLINIC_ID);
  assert.equal(schedule.rules.find((rule) => rule.weekday === 7)?.isWorkingDay, true);
});

test("расписание всегда показывает семь дней", async () => {
  const schedule = await getDashboardSchedule(PRIMARY_CLINIC_ID);
  assert.deepEqual(
    schedule.rules.map((rule) => rule.weekday),
    [1, 2, 3, 4, 5, 6, 7],
  );
});

test("авторежим админки включает отправку WhatsApp в ядре", async () => {
  await saveDashboardSettings(PRIMARY_CLINIC_ID, {
    mode: "auto",
    tone: "friendly",
    language: "ru",
    greetingText: "Здравствуйте, я автоматический помощник стоматологии.",
    emergencyText: "Передаю обращение администратору клиники для безопасного ответа.",
  });

  const settings = await dentalRepository.getAgentSettings(PRIMARY_CLINIC_ID);
  assert.equal(settings.mode, "automatic");
  assert.equal(settings.tone, "warm");
});

test("двуязычный режим переживает открытие и сохранение настроек", async () => {
  // Значение по умолчанию — ru_kk. Если модель админки его не представляет,
  // владелец открывает страницу настроек, нажимает «Сохранить» и молча теряет
  // казахский язык.
  const shown = await getDashboardSettings(PRIMARY_CLINIC_ID);
  assert.equal(shown.language, "ru_kk");

  await saveDashboardSettings(PRIMARY_CLINIC_ID, {
    mode: shown.mode,
    tone: shown.tone,
    language: shown.language,
    greetingText: shown.greetingText,
    emergencyText: shown.emergencyText,
  });

  const settings = await dentalRepository.getAgentSettings(PRIMARY_CLINIC_ID);
  assert.equal(settings.language, "ru_kk");
});

test("исключение из админки попадает в расписание агента", async () => {
  const created = await saveDashboardException(PRIMARY_CLINIC_ID, {
    date: "2030-07-15",
    type: "day_off",
    range: null,
    reason: "Выходной врача",
  });

  const exception = (
    await dentalRepository.listAvailabilityExceptions(PRIMARY_CLINIC_ID)
  ).find((item) => item.id === created.id);
  assert.equal(exception?.type, "day_off");
  assert.equal(exception?.startDate, "2030-07-15");
});

test("отпуска не дублируются в расписании — у них отдельный экран", async () => {
  await dentalRepository.addAvailabilityException(PRIMARY_CLINIC_ID, {
    type: "vacation",
    startDate: "2030-08-01",
    endDate: "2030-08-14",
    startTime: null,
    endTime: null,
    reason: "Отпуск",
  });

  const schedule = await getDashboardSchedule(PRIMARY_CLINIC_ID);
  assert.equal(
    schedule.exceptions.some((item) => item.reason === "Отпуск"),
    false,
  );
});
