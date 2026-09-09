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
