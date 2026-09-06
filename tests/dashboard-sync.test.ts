import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import {
  syncDashboardSchedule,
  syncDashboardException,
  syncDashboardService,
  syncDashboardSettings,
} from "@/lib/dashboard-sync";
import { dentalRepository } from "@/lib/data/repository";
import { DEMO_CLINIC_ID } from "@/lib/data/seed";

beforeEach(() => {
  globalThis.dentalFlowStore = undefined;
});

test("изменение цены в dashboard применяется к ответам агента", () => {
  syncDashboardService({
    id: "svc-caries",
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
    updatedAt: new Date().toISOString(),
  });

  const service = dentalRepository
    .listServices(DEMO_CLINIC_ID)
    .find((item) => item.id === "service_therapy");
  assert.equal(service?.priceType, "fixed");
  assert.equal(service?.priceFrom, 21_000);
  assert.equal(service?.agentNotes, "Не обещать окончательную стоимость до осмотра.");
});

test("рабочий интервал dashboard применяется к расчёту слотов", () => {
  syncDashboardSchedule([
    {
      weekday: 1,
      isWorkingDay: true,
      intervals: [{ start: "10:00", end: "16:00" }],
      breaks: [{ start: "12:00", end: "13:00" }],
    },
  ]);

  const monday = dentalRepository
    .listAvailability(DEMO_CLINIC_ID)
    .find((item) => item.dayOfWeek === 1);
  assert.equal(monday?.startTime, "10:00");
  assert.equal(monday?.endTime, "16:00");
  assert.equal(monday?.breakStart, "12:00");
});

test("авторежим dashboard включает отправку WhatsApp в ядре", () => {
  syncDashboardSettings({
    mode: "auto",
    tone: "friendly",
    language: "ru",
    greetingText: "Здравствуйте, я автоматический помощник стоматологии.",
    emergencyText: "Передаю обращение администратору клиники для безопасного ответа.",
    updatedAt: new Date().toISOString(),
  });

  const settings = dentalRepository.getAgentSettings(DEMO_CLINIC_ID);
  assert.equal(settings.mode, "automatic");
  assert.equal(settings.tone, "warm");
});

test("исключение из dashboard попадает в расписание агента", () => {
  syncDashboardException({
    id: "test-day-off",
    date: "2030-07-15",
    type: "day_off",
    range: null,
    reason: "Выходной врача",
  });

  const exception = dentalRepository
    .listAvailabilityExceptions(DEMO_CLINIC_ID)
    .find((item) => item.id === "dashboard_exception_test-day-off");
  assert.equal(exception?.type, "day_off");
  assert.equal(exception?.startDate, "2030-07-15");
});
