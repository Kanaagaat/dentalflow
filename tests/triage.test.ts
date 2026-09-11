import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { assessHandoffNeed } from "@/lib/agent/triage";
import { processPatientMessage } from "@/lib/agent/process-message";
import { dentalRepository } from "@/lib/data/repository";
import { PRIMARY_CLINIC_ID } from "@/lib/data/clinic";
import { installDemoClinic } from "./fixtures";

/**
 * Граница между «пациенту больно» и «пациенту нужен человек».
 *
 * Жалоба на боль — самая частая первая фраза в стоматологии. Пока она означала
 * передачу администратору, агент терял ровно те обращения, ради которых его и
 * ставили: пациент хотел записаться, а получал «сейчас подключу человека».
 */

beforeEach(() => {
  installDemoClinic();
  delete process.env.OPENAI_API_KEY;
  delete process.env.AI_GATEWAY_API_KEY;
  delete process.env.VERCEL_OIDC_TOKEN;
});

const CONSULTED = [
  "блин зуб болит",
  "Зуб болит, что делать?",
  "сильно болит зуб",
  "болит зуб уже второй день, хочу на диагностику",
  "ноет зуб от холодного",
  "откололся кусочек зуба",
  "тісім ауырады",
];

const HANDED_OFF = [
  "мне хуево помогите умираю",
  "мне очень плохо",
  "не могу терпеть, боль невыносимая",
  "спасите",
  "щека опухла и температура 39",
  "кровь не останавливается после удаления",
  "не могу дышать",
  "позовите администратора",
  "хочу поговорить с человеком",
  "администраторды қосыңызшы",
];

test("обычная жалоба на боль остаётся у агента", () => {
  for (const message of CONSULTED) {
    assert.equal(assessHandoffNeed(message), null, `не должно передаваться: ${message}`);
  }
});

test("прямая просьба о помощи и красные флаги уходят человеку", () => {
  for (const message of HANDED_OFF) {
    assert.ok(assessHandoffNeed(message), `должно передаваться: ${message}`);
  }
});

test("экстренность и просьба о человеке различаются по причине", () => {
  assert.equal(assessHandoffNeed("умираю от боли")?.trigger, "medical_emergency");
  assert.equal(assessHandoffNeed("дайте администратора")?.trigger, "human_request");
});

test("«зуб болит» доводится до записи, а не до администратора", async () => {
  const reply = await processPatientMessage({
    clinicId: PRIMARY_CLINIC_ID,
    conversationId: "test_toothache",
    patientName: "Пациент",
    patientPhone: "+77000000001",
    message: "блин зуб болит, хочу на диагностику",
  });

  assert.equal(reply.handoff, false);
  assert.equal(
    (await dentalRepository.getConversation(PRIMARY_CLINIC_ID, "test_toothache"))?.status,
    "agent_active",
  );
});

test("прямой крик о помощи по-прежнему поднимает администратора", async () => {
  const reply = await processPatientMessage({
    clinicId: PRIMARY_CLINIC_ID,
    conversationId: "test_distress",
    patientName: "Пациент",
    patientPhone: "+77000000002",
    message: "мне хуево, помогите, умираю",
  });

  assert.equal(reply.handoff, true);
  assert.equal(
    (await dentalRepository.getConversation(PRIMARY_CLINIC_ID, "test_distress"))?.status,
    "waiting_human",
  );
});

test("без модели жалоба на боль тоже доводится до времени приёма", async () => {
  const reply = await processPatientMessage({
    clinicId: PRIMARY_CLINIC_ID,
    conversationId: "test_toothache_slots",
    patientName: "Пациент",
    patientPhone: "+77000000003",
    message: "блин зуб болит",
  });

  assert.equal(reply.handoff, false);
  assert.ok(reply.slots?.length, "агент должен предложить время, а не общую фразу");
  assert.match(reply.text, /Первичная консультация/);
});
