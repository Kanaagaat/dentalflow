import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { dentalRepository } from "@/lib/data/repository";
import { PRIMARY_CLINIC_ID } from "@/lib/data/clinic";
import { GET as releaseHandoffsRoute } from "@/app/api/agent/release-handoffs/route";
import { installDemoClinic } from "./fixtures";

/**
 * Суточный предохранитель на случай, когда администратор взял диалог себе и
 * забыл отдать его обратно агенту.
 */

const TAKEN = "wa_77003334455";
const WAITING = "wa_77004445566";
const UNTOUCHED = "wa_77005556677";

const ORIGINAL_SECRET = process.env.CRON_SECRET;

beforeEach(() => {
  installDemoClinic();
  delete process.env.CRON_SECRET;
});

process.on("exit", () => {
  if (ORIGINAL_SECRET !== undefined) process.env.CRON_SECRET = ORIGINAL_SECRET;
});

async function seedConversations() {
  await dentalRepository.ensureConversation(PRIMARY_CLINIC_ID, TAKEN, "Пациент 1", "77003334455");
  await dentalRepository.takeConversation(PRIMARY_CLINIC_ID, TAKEN);

  await dentalRepository.ensureConversation(PRIMARY_CLINIC_ID, WAITING, "Пациент 2", "77004445566");
  await dentalRepository.markHandoff(PRIMARY_CLINIC_ID, WAITING, "Пациент попросил администратора");

  await dentalRepository.ensureConversation(PRIMARY_CLINIC_ID, UNTOUCHED, "Пациент 3", "77005556677");
}

test("releaseStaleHandoffs возвращает агента во все захваченные диалоги", async () => {
  await seedConversations();

  // Демо-клиника уже содержит один диалог в waiting_human ("conversation_1") —
  // тик обязан подхватить и его, не только только что заведённые.
  const released = await dentalRepository.releaseStaleHandoffs();
  assert.equal(released.length, 3);

  const taken = await dentalRepository.getConversation(PRIMARY_CLINIC_ID, TAKEN);
  assert.equal(taken?.status, "agent_active");
  assert.equal(taken?.handoffReason, null);

  const waiting = await dentalRepository.getConversation(PRIMARY_CLINIC_ID, WAITING);
  assert.equal(waiting?.status, "agent_active");
  assert.equal(waiting?.handoffReason, null);

  const untouched = await dentalRepository.getConversation(PRIMARY_CLINIC_ID, UNTOUCHED);
  assert.equal(untouched?.status, "agent_active", "и так был у агента — тик не должен его ломать");

  const resolved = await dentalRepository.getConversation(PRIMARY_CLINIC_ID, "conversation_3");
  assert.equal(resolved?.status, "resolved", "завершённый диалог тик не должен реанимировать");
});

test("повторный тик безопасен: второй проход ничего не находит", async () => {
  await seedConversations();
  await dentalRepository.releaseStaleHandoffs();

  const secondPass = await dentalRepository.releaseStaleHandoffs();
  assert.equal(secondPass.length, 0);
});

test("маршрут крона требует CRON_SECRET, когда он задан", async () => {
  await seedConversations();
  process.env.CRON_SECRET = "test-secret";

  const denied = await releaseHandoffsRoute(
    new Request("https://example.test/api/agent/release-handoffs"),
  );
  assert.equal(denied.status, 401);

  const allowed = await releaseHandoffsRoute(
    new Request("https://example.test/api/agent/release-handoffs", {
      headers: { authorization: "Bearer test-secret" },
    }),
  );
  assert.equal(allowed.status, 200);
  const body = await allowed.json();
  assert.equal(body.released, 3);

  delete process.env.CRON_SECRET;
});
