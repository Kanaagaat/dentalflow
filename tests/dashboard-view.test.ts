import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import {
  getDashboardOverview,
  listDashboardAppointments,
  listDashboardConversations,
} from "@/lib/dashboard-view";
import { dentalRepository } from "@/lib/data/repository";
import { PRIMARY_CLINIC_ID } from "@/lib/data/clinic";
import { installDemoClinic } from "./fixtures";

beforeEach(() => {
  installDemoClinic();
});

const THREE_DAYS_AGO = new Date(Date.now() - 3 * 24 * 60 * 60_000).toISOString();

/**
 * Сдвигает время последнего сообщения в прошлое.
 *
 * Через хранилище напрямую, а не через объект из `getConversation`: репозиторий
 * отдаёт копии, и правка копии в базу не попадёт. Метода «состарить диалог» в
 * контракте нет и быть не должно — это нужно только тесту.
 */
function backdate(id: string, lastMessageAt: string) {
  const conversation = globalThis.dentalFlowStore?.conversations.find(
    (item) => item.id === id && item.clinicId === PRIMARY_CLINIC_ID,
  );
  if (conversation) conversation.lastMessageAt = lastMessageAt;
}

async function conversationWaitingSince(id: string, lastMessageAt: string) {
  await dentalRepository.ensureConversation(PRIMARY_CLINIC_ID, id, "Пациент", "+7 700 000 00 00");
  await dentalRepository.addMessage(PRIMARY_CLINIC_ID, id, {
    role: "patient",
    body: "А сколько будет стоить коронка?",
  });
  backdate(id, lastMessageAt);
}

test("обращение без ответа двое суток считается потерянным", async () => {
  await conversationWaitingSince("wa_lost", THREE_DAYS_AGO);

  const conversations = await listDashboardConversations(PRIMARY_CLINIC_ID);
  assert.equal(conversations.find((item) => item.id === "wa_lost")?.status, "lost");

  const overview = await getDashboardOverview(PRIMARY_CLINIC_ID);
  assert.equal(overview.lostConversationsCount, 1);
});

test("свежее обращение потерянным не считается", async () => {
  await conversationWaitingSince("wa_fresh", new Date().toISOString());

  const overview = await getDashboardOverview(PRIMARY_CLINIC_ID);
  assert.equal(overview.lostConversationsCount, 0);
});

test("диалог, где последним ответила клиника, не потерян", async () => {
  await conversationWaitingSince("wa_answered", THREE_DAYS_AGO);
  await dentalRepository.addMessage(PRIMARY_CLINIC_ID, "wa_answered", {
    role: "agent",
    body: "Коронка стоит от 60 000 ₸.",
  });
  backdate("wa_answered", THREE_DAYS_AGO);

  const overview = await getDashboardOverview(PRIMARY_CLINIC_ID);
  assert.equal(overview.lostConversationsCount, 0);
});

test("метрика меняется вместе с данными, а не остаётся константой", async () => {
  // Прежняя реализация возвращала жёстко зашитую шестёрку при любых данных.
  const empty = await getDashboardOverview(PRIMARY_CLINIC_ID);
  await conversationWaitingSince("wa_lost_1", THREE_DAYS_AGO);
  await conversationWaitingSince("wa_lost_2", THREE_DAYS_AGO);
  const filled = await getDashboardOverview(PRIMARY_CLINIC_ID);

  assert.equal(empty.lostConversationsCount, 0);
  assert.equal(filled.lostConversationsCount, 2);
});

/**
 * Прошедший приём не должен выглядеть как предстоящий: в календаре клиники
 * вчерашняя запись со статусом «Подтверждена» неотличима от завтрашней.
 */
async function appointmentAt(startsAt: string, endsAt: string, phone: string) {
  return dentalRepository.createAppointment(PRIMARY_CLINIC_ID, {
    patientName: "Пациент",
    patientPhone: phone,
    serviceId: "service_consultation",
    startsAt,
    endsAt,
    source: "admin",
  });
}

test("прошедший приём показывается завершённым, а перенос не теряется", async () => {
  const past = await appointmentAt(
    new Date(Date.now() - 3 * 60 * 60_000).toISOString(),
    new Date(Date.now() - 2 * 60 * 60_000).toISOString(),
    "77001110001",
  );
  const future = await appointmentAt(
    new Date(Date.now() + 3 * 60 * 60_000).toISOString(),
    new Date(Date.now() + 4 * 60 * 60_000).toISOString(),
    "77001110002",
  );

  const appointments = await listDashboardAppointments(PRIMARY_CLINIC_ID);
  assert.equal(appointments.find((item) => item.id === past.id)?.status, "completed");
  assert.equal(appointments.find((item) => item.id === future.id)?.status, "confirmed");

  await dentalRepository.updateAppointment(PRIMARY_CLINIC_ID, future.id, {
    rescheduledAt: new Date().toISOString(),
  });
  const afterMove = await listDashboardAppointments(PRIMARY_CLINIC_ID);
  assert.ok(afterMove.find((item) => item.id === future.id)?.rescheduledAt);

  // «Завершена» — это состоявшийся приём. Отменённый прошедшим временем таким не становится.
  await dentalRepository.updateAppointment(PRIMARY_CLINIC_ID, past.id, {
    status: "cancelled",
  });
  const afterCancel = await listDashboardAppointments(PRIMARY_CLINIC_ID);
  assert.equal(afterCancel.find((item) => item.id === past.id)?.status, "cancelled");
});
