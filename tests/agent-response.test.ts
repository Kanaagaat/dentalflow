import assert from "node:assert/strict";
import { test } from "node:test";
import { formatPatientFacingText } from "@/lib/agent/response-text";

test("ответ модели превращается в аккуратный обычный текст", () => {
  const formatted = formatPatientFacingText(
    "## Стоимость\n- **Лечение кариеса** — `18 000 ₸`\n- __Консультация__ — 5 000 ₸",
  );

  assert.equal(
    formatted,
    "Стоимость\n• Лечение кариеса — 18 000 ₸\n• Консультация — 5 000 ₸",
  );
  assert.doesNotMatch(formatted, /[*_`#]/);
});

test("подряд идущие одинаковые строки не повторяются", () => {
  assert.equal(
    formatPatientFacingText("Подскажите услугу.\nПодскажите услугу.\n\nСпасибо."),
    "Подскажите услугу.\n\nСпасибо.",
  );
});

test("склеенный в строку список разворачивается в строки", () => {
  assert.equal(
    formatPatientFacingText("Свободное время: • чт 09:00 • чт 10:00 • пт 11:00"),
    "Свободное время:\n• чт 09:00\n• чт 10:00\n• пт 11:00",
  );
  assert.equal(
    formatPatientFacingText("Могу предложить: 1. чт 09:00 2. чт 10:00 3. пт 11:00"),
    "Могу предложить:\n1. чт 09:00\n2. чт 10:00\n3. пт 11:00",
  );
});

test("одиночный номер посреди предложения списком не считается", () => {
  const text = "Осмотр стоит 5 000 ₸. Записать вас на 2. вариант?";
  assert.equal(formatPatientFacingText(text), text);
});

test("уже расставленные переносы не удваиваются", () => {
  const text = "Цены:\n• Кариес — 18 000 ₸\n• Осмотр — 5 000 ₸";
  assert.equal(formatPatientFacingText(text), text);
});
