/**
 * Одинаковое начало системного промпта.
 *
 * OpenAI кеширует совпадающее начало промпта — это и дешевле, и быстрее. Раньше
 * первой же строкой шли текущие минуты, и промпт отличался на каждом запросе:
 * кеш не срабатывал ни разу. Меняющиеся части — время, даты, пациент,
 * приветствие — должны стоять в конце.
 */

import assert from "node:assert/strict";
import { test } from "node:test";
import { buildDentalAgentPrompt } from "@/lib/agent/system-prompt";
import { defaultAgentSettings } from "@/lib/data/defaults";

function prompt(patient: string, isFirstReply: boolean) {
  return buildDentalAgentPrompt({
    clinicName: "Семейная стоматология",
    timeZone: "Asia/Almaty",
    settings: { ...defaultAgentSettings(), greeting: "Здравствуйте! Это клиника." },
    staff: ["Иван Петров, терапевт"],
    patient: { name: patient, upcoming: [`${patient}: пн, 7 сент., 10:00`], visits: [] },
    isFirstReply,
  }).instructions;
}

test("правила идут до времени, дат и данных пациента", () => {
  const text = prompt("Айгерим", true);
  const policyEnd = text.indexOf("Версия политики");
  assert.ok(policyEnd > 0);
  for (const dynamic of ["Текущие дата и время клиники:", "# Даты на ближайшую неделю", "Айгерим", "# Первое сообщение"]) {
    assert.ok(text.indexOf(dynamic) > policyEnd, `«${dynamic}» должно стоять после правил`);
  }
});

test("у разных пациентов общее начало промпта — почти весь промпт", () => {
  const first = prompt("Айгерим", true);
  const second = prompt("Данияр", false);
  let common = 0;
  while (common < first.length && first[common] === second[common]) common += 1;
  assert.ok(
    common / Math.min(first.length, second.length) > 0.8,
    `совпадает только ${common} символов из ${Math.min(first.length, second.length)}`,
  );
});
