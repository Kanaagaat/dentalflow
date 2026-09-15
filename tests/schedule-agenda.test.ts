import assert from "node:assert/strict";
import { test } from "node:test";
import {
  buildAgendaDay,
  dayBreaks,
  subtractSpans,
  weekdayOf,
} from "@/components/dashboard/schedule/agenda";
import type {
  Appointment,
  AvailabilityRule,
  Weekday,
} from "@/lib/types";

/**
 * Агенда — единственное место, где клиент рассуждает о расписании сам: он
 * показывает свободные окна между приёмами. Ошибка здесь стоит дорого — админ
 * предложит пациенту время, которое сервер потом отклонит, или наоборот
 * промолчит о реально свободном часе.
 */

const DATE = "2026-09-15"; // вторник

function rule(weekday: Weekday): AvailabilityRule {
  return {
    weekday,
    isWorkingDay: true,
    intervals: [{ start: "09:00", end: "18:00" }],
    breaks: [{ start: "13:00", end: "14:00" }],
  };
}

function appointment(
  id: string,
  start: string,
  end: string,
  status: Appointment["status"] = "confirmed",
): Appointment {
  return {
    id,
    patientName: "Асель Досжанова",
    patientPhone: "+7 700 123 45 67",
    serviceId: "service-1",
    serviceName: "Лечение кариеса",
    start: `${DATE}T${start}:00`,
    end: `${DATE}T${end}:00`,
    status,
    source: "manual",
  };
}

test("weekdayOf отдаёт ISO-номер дня недели", () => {
  assert.equal(weekdayOf("2026-09-15"), 2);
  assert.equal(weekdayOf("2026-09-20"), 7);
});

test("subtractSpans вырезает занятое и отбрасывает огрызки короче 15 минут", () => {
  const free = subtractSpans(
    [{ start: 540, end: 1080 }],
    [
      { start: 540, end: 600 },
      { start: 600, end: 610 },
      { start: 780, end: 840 },
    ],
  );

  assert.deepEqual(free, [
    { start: 610, end: 780 },
    { start: 840, end: 1080 },
  ]);
});

test("между приёмами появляется строка свободного времени", () => {
  const { rows, isDayOff } = buildAgendaDay({
    date: DATE,
    appointments: [appointment("a1", "09:00", "09:30"), appointment("a2", "10:00", "11:00")],
    rules: [rule(2)],
    exceptions: [],
    vacations: [],
  });

  assert.equal(isDayOff, false);
  const free = rows.filter((row) => row.kind === "free");
  assert.equal(free[0].start, 570); // 09:30
  assert.equal(free[0].end, 600); // 10:00

  const gap = rows.findIndex((row) => row.kind === "free");
  assert.equal(rows[gap - 1].kind, "appointment");
  assert.equal(rows[gap + 1].kind, "appointment");
});

test("перерыв показан строкой и не попадает в свободные окна", () => {
  const { rows } = buildAgendaDay({
    date: DATE,
    appointments: [],
    rules: [rule(2)],
    exceptions: [],
    vacations: [],
  });

  const breaks = rows.filter((row) => row.kind === "break");
  assert.equal(breaks.length, 1);
  assert.equal(breaks[0].start, 780);

  const free = rows.filter((row) => row.kind === "free");
  assert.deepEqual(
    free.map((row) => [row.start, row.end]),
    [
      [540, 780],
      [840, 1080],
    ],
  );
});

test("отменённая запись остаётся в списке, но освобождает время", () => {
  const { rows } = buildAgendaDay({
    date: DATE,
    appointments: [appointment("a1", "10:00", "11:00", "cancelled")],
    rules: [rule(2)],
    exceptions: [],
    vacations: [],
  });

  assert.equal(rows.filter((row) => row.kind === "appointment").length, 1);
  const free = rows.filter((row) => row.kind === "free");
  assert.ok(free.some((row) => row.start <= 600 && row.end >= 660));
});

test("выходной по расписанию не предлагает свободных окон", () => {
  const { rows, isDayOff } = buildAgendaDay({
    date: DATE,
    appointments: [],
    rules: [{ ...rule(2), isWorkingDay: false }],
    exceptions: [],
    vacations: [],
  });

  assert.equal(isDayOff, true);
  assert.deepEqual(rows, []);
});

test("разовое исключение перекрывает рабочий день", () => {
  const { isDayOff } = buildAgendaDay({
    date: DATE,
    appointments: [],
    rules: [rule(2)],
    exceptions: [
      { id: "e1", date: DATE, type: "day_off", range: null, reason: "Санобработка" },
    ],
    vacations: [],
  });

  assert.equal(isDayOff, true);
});

test("блокировка времени показана причиной и закрывает окно", () => {
  const { rows } = buildAgendaDay({
    date: DATE,
    appointments: [],
    rules: [rule(2)],
    exceptions: [
      {
        id: "e1",
        date: DATE,
        type: "time_block",
        range: { start: "15:00", end: "17:00" },
        reason: "Поставка материалов",
      },
    ],
    vacations: [],
  });

  const blocked = rows.find((row) => row.kind === "break" && row.start === 900);
  assert.equal(blocked?.kind === "break" ? blocked.label : null, "Поставка материалов");
  assert.ok(!rows.some((row) => row.kind === "free" && row.start < 1020 && row.end > 900));
});

test("без загруженного расписания свободные окна не выдумываются", () => {
  const { rows } = buildAgendaDay({
    date: DATE,
    appointments: [appointment("a1", "10:00", "11:00")],
    rules: null,
    exceptions: [],
    vacations: [],
  });

  assert.deepEqual(
    rows.map((row) => row.kind),
    ["appointment"],
  );
});

test("отпуск попадает в подпись над списком", () => {
  const { vacationNote } = buildAgendaDay({
    date: DATE,
    appointments: [],
    rules: [rule(2)],
    exceptions: [],
    vacations: [
      { id: "v1", startDate: "2026-09-10", endDate: "2026-09-20", reason: "Анна в отпуске" },
    ],
  });

  assert.equal(vacationNote, "Анна в отпуске: 10 сентября — 20 сентября");
});

/**
 * Перерывы считает одна функция на оба представления: агенда рисует их строкой,
 * сетка дня — штриховкой. Разойдись они, перерыв существовал бы в списке и
 * пропадал в календаре, куда администратор смотрит чаще.
 */
test("перерывы и блокировки дня одинаковы для агенды и для сетки", () => {
  const exceptions = [
    {
      id: "block-1",
      date: DATE,
      type: "time_block" as const,
      range: { start: "16:00", end: "17:00" },
      reason: "Кварцевание",
    },
  ];

  const breaks = dayBreaks({ date: DATE, rules: [rule(2)], exceptions });
  assert.deepEqual(
    breaks.map((item) => [item.start, item.end, item.label]),
    [
      [780, 840, "перерыв"],
      [960, 1020, "Кварцевание"],
    ],
  );

  const { rows } = buildAgendaDay({
    date: DATE,
    appointments: [],
    rules: [rule(2)],
    exceptions,
    vacations: [],
  });
  assert.deepEqual(
    rows.filter((row) => row.kind === "break").map((row) => [row.start, row.end]),
    breaks.map((item) => [item.start, item.end]),
  );
});
