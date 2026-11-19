import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { checkAppointmentSlot, listAvailableSlots } from "@/lib/booking/slots";
import {
  AbsenceError,
  endStaffAbsence,
  listAbsencesWithAffected,
  markStaffAbsent,
} from "@/lib/booking/absences";
import { findDueAppointmentReminders } from "@/lib/reminders/service";
import {
  scheduleAppointmentReminder,
  setReminderQueueSender,
  type ReminderWakeup,
} from "@/lib/reminders/queue";
import { dentalRepository } from "@/lib/data/repository";
import { PRIMARY_CLINIC_ID } from "@/lib/data/clinic";
import { GET as listAbsences, POST as createAbsence } from "@/app/api/dashboard/absences/route";
import { DELETE as deleteAbsence } from "@/app/api/dashboard/absences/[id]/route";
import { GET as listAppointments } from "@/app/api/dashboard/appointments/route";
import { demoStaff, installDemoClinic, signedInCookie } from "./fixtures";

// 2030-06-03 — понедельник, клиника (Asia/Almaty, UTC+5) в этот день работает.
const MONDAY = "2030-06-03";
const TUESDAY = "2030-06-04";
const NOW = new Date("2030-06-03T04:00:00.000Z");

const ivan = demoStaff();
const aigul = demoStaff({ id: "staff_hygienist", firstName: "Айгуль", lastName: "Сеитова" });

beforeEach(async () => {
  installDemoClinic();
  await dentalRepository.upsertStaff(PRIMARY_CLINIC_ID, ivan);
  await dentalRepository.upsertStaff(PRIMARY_CLINIC_ID, aigul);
  await dentalRepository.updateAgentSettings(PRIMARY_CLINIC_ID, {
    remindersEnabled: true,
    reminderLeadHours: 2,
  });
});

async function book(staffId: string, startsAt: string, endsAt: string, name = "Пациент") {
  return dentalRepository.createAppointment(PRIMARY_CLINIC_ID, {
    patientName: name,
    patientPhone: "+77001234567",
    serviceId: "service_consultation",
    startsAt,
    endsAt,
    source: "admin",
    staffId,
  });
}

const dueIds = async () =>
  (await findDueAppointmentReminders(PRIMARY_CLINIC_ID, new Date("2030-06-03T08:00:00.000Z"))).map(
    (item) => item.id,
  );

test("слоты отсутствующего врача закрыты, остальные врачи принимают", async () => {
  await markStaffAbsent(PRIMARY_CLINIC_ID, {
    staffId: ivan.id,
    startDate: MONDAY,
    endDate: MONDAY,
    reason: "Болезнь",
  });

  const options = { dateOnly: true } as const;
  const absent = await listAvailableSlots(PRIMARY_CLINIC_ID, 30, 50, MONDAY, {
    ...options,
    staffId: ivan.id,
  });
  const other = await listAvailableSlots(PRIMARY_CLINIC_ID, 30, 50, MONDAY, {
    ...options,
    staffId: aigul.id,
  });
  assert.equal(absent.length, 0);
  assert.ok(other.length > 0);

  const nextDay = await listAvailableSlots(PRIMARY_CLINIC_ID, 30, 50, TUESDAY, {
    ...options,
    staffId: ivan.id,
  });
  assert.ok(nextDay.length > 0, "на следующий день врач снова принимает");
});

test("запись к отсутствующему врачу отклоняется, к другому — проходит", async () => {
  await markStaffAbsent(PRIMARY_CLINIC_ID, {
    staffId: ivan.id,
    startDate: MONDAY,
    endDate: MONDAY,
    reason: "",
  });
  const slot = {
    serviceId: "service_consultation",
    startsAt: "2030-06-03T05:00:00.000Z",
    endsAt: "2030-06-03T05:30:00.000Z",
  };

  const denied = await checkAppointmentSlot(PRIMARY_CLINIC_ID, { ...slot, staffId: ivan.id });
  assert.equal(denied.ok, false);
  if (!denied.ok) {
    assert.match(denied.reason, /отсутствует/);
    assert.equal(denied.conflict?.kind, "absent");
  }
  assert.deepEqual(
    await checkAppointmentSlot(PRIMARY_CLINIC_ID, { ...slot, staffId: aigul.id }),
    { ok: true },
  );
});

test("отсутствие врача не закрывает день клиники и не попадает в общий список исключений", async () => {
  await markStaffAbsent(PRIMARY_CLINIC_ID, {
    staffId: ivan.id,
    startDate: MONDAY,
    endDate: MONDAY,
    reason: "",
  });
  const cookie = await signedInCookie();
  const { GET: getSchedule } = await import("@/app/api/dashboard/schedule/route");
  const schedule = (await (
    await getSchedule(new Request("https://example.test/api/dashboard/schedule", { headers: { cookie } }))
  ).json()) as { exceptions: unknown[] };
  assert.equal(schedule.exceptions.length, 0);
});

test("затронутые записи: только этого врача, будущие и не отменённые", async () => {
  const mine = await book(ivan.id, "2030-06-03T09:00:00.000Z", "2030-06-03T09:30:00.000Z", "Мой");
  const cancelled = await book(ivan.id, "2030-06-03T07:00:00.000Z", "2030-06-03T07:30:00.000Z");
  await dentalRepository.updateAppointment(PRIMARY_CLINIC_ID, cancelled.id, { status: "cancelled" });
  const past = await book(ivan.id, "2030-06-03T03:00:00.000Z", "2030-06-03T03:30:00.000Z", "Прошлый");
  const elsewhere = await book(aigul.id, "2030-06-03T09:00:00.000Z", "2030-06-03T09:30:00.000Z");
  const otherDay = await book(ivan.id, "2030-06-04T09:00:00.000Z", "2030-06-04T09:30:00.000Z");

  const { affected } = await markStaffAbsent(
    PRIMARY_CLINIC_ID,
    { staffId: ivan.id, startDate: MONDAY, endDate: MONDAY, reason: "" },
    NOW,
  );
  const ids = affected.map((item) => item.id);
  assert.deepEqual(ids, [mine.id]);
  for (const excluded of [cancelled, past, elsewhere, otherDay]) {
    assert.equal(ids.includes(excluded.id), false);
  }
  assert.equal((await listAbsencesWithAffected(PRIMARY_CLINIC_ID, NOW))[0]?.affected.length, 1);
});

test("напоминания на старое время приостановлены до решения администратора", async () => {
  const hit = await book(ivan.id, "2030-06-03T09:30:00.000Z", "2030-06-03T10:00:00.000Z");
  const safe = await book(aigul.id, "2030-06-03T08:30:00.000Z", "2030-06-03T09:00:00.000Z");
  const { absence } = await markStaffAbsent(PRIMARY_CLINIC_ID, {
    staffId: ivan.id,
    startDate: MONDAY,
    endDate: MONDAY,
    reason: "",
  });
  assert.deepEqual(await dueIds(), [safe.id], "запись другого врача напоминается как обычно");

  await dentalRepository.updateAppointment(PRIMARY_CLINIC_ID, hit.id, { staffId: aigul.id });
  assert.deepEqual((await dueIds()).toSorted(), [hit.id, safe.id].toSorted(), "другой врач — напоминание вернулось");
  await dentalRepository.updateAppointment(PRIMARY_CLINIC_ID, hit.id, { staffId: ivan.id });
  assert.deepEqual(await dueIds(), [safe.id]);

  await endStaffAbsence(PRIMARY_CLINIC_ID, absence.id);
  assert.deepEqual((await dueIds()).toSorted(), [hit.id, safe.id].toSorted(), "врач придёт — напоминание вернулось");
});

test("будильник очереди на старое время не ставится, пока врач отсутствует", async () => {
  const sent: ReminderWakeup[] = [];
  setReminderQueueSender(async (_topic, payload) => {
    sent.push(payload);
  });
  try {
    const now = new Date("2030-06-03T04:00:00.000Z");
    const hit = await book(ivan.id, "2030-06-03T09:30:00.000Z", "2030-06-03T10:00:00.000Z");
    const { absence } = await markStaffAbsent(PRIMARY_CLINIC_ID, {
      staffId: ivan.id,
      startDate: MONDAY,
      endDate: MONDAY,
      reason: "",
    });
    assert.equal(await scheduleAppointmentReminder(PRIMARY_CLINIC_ID, hit, now), false);
    assert.equal(sent.length, 0);

    await endStaffAbsence(PRIMARY_CLINIC_ID, absence.id);
    assert.equal(await scheduleAppointmentReminder(PRIMARY_CLINIC_ID, hit, now), true);
    assert.equal(sent.length, 1);
  } finally {
    setReminderQueueSender(null);
  }
});

test("нельзя отметить отсутствие несуществующего врача или с перевёрнутыми датами", async () => {
  await assert.rejects(
    markStaffAbsent(PRIMARY_CLINIC_ID, { staffId: "nobody", startDate: MONDAY, endDate: MONDAY, reason: "" }),
    AbsenceError,
  );
  await assert.rejects(
    markStaffAbsent(PRIMARY_CLINIC_ID, { staffId: ivan.id, startDate: TUESDAY, endDate: MONDAY, reason: "" }),
    AbsenceError,
  );
});

test("API: отметка показывает затронутые записи, список помечает напоминание, удаление открывает слоты", async () => {
  const cookie = await signedInCookie();
  const hit = await book(ivan.id, "2030-06-03T09:30:00.000Z", "2030-06-03T10:00:00.000Z", "Асель");
  const headers = { "content-type": "application/json", cookie };

  const created = await createAbsence(
    new Request("https://example.test/api/dashboard/absences", {
      method: "POST",
      headers,
      body: JSON.stringify({ staffId: ivan.id, startDate: MONDAY, endDate: MONDAY, reason: "Болезнь" }),
    }),
  );
  assert.equal(created.status, 201);
  const view = (await created.json()) as {
    id: string;
    staffName: string;
    affected: Array<{ id: string; patientName: string }>;
  };
  assert.match(view.staffName, /Петров/);
  assert.deepEqual(view.affected.map((item) => item.id), [hit.id]);

  const appointments = (await (
    await listAppointments(new Request("https://example.test/api/dashboard/appointments", { headers: { cookie } }))
  ).json()) as Array<{ id: string; reminderStatus: string }>;
  assert.equal(appointments.find((item) => item.id === hit.id)?.reminderStatus, "paused");

  const listed = await listAbsences(new Request("https://example.test/api/dashboard/absences", { headers: { cookie } }));
  assert.equal(listed.status, 200);

  const unknown = await createAbsence(
    new Request("https://example.test/api/dashboard/absences", {
      method: "POST",
      headers,
      body: JSON.stringify({ staffId: "nobody", startDate: MONDAY, endDate: MONDAY }),
    }),
  );
  assert.equal(unknown.status, 400);

  const anonymous = await createAbsence(
    new Request("https://example.test/api/dashboard/absences", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ staffId: ivan.id, startDate: MONDAY, endDate: MONDAY }),
    }),
  );
  assert.ok(anonymous.status === 401 || anonymous.status === 403);

  const removed = await deleteAbsence(
    new Request(`https://example.test/api/dashboard/absences/${view.id}`, { method: "DELETE", headers: { cookie } }),
    { params: Promise.resolve({ id: view.id }) },
  );
  assert.equal(removed.status, 204);
  const reopened = await listAvailableSlots(PRIMARY_CLINIC_ID, 30, 5, MONDAY, {
    dateOnly: true,
    staffId: ivan.id,
  });
  assert.ok(reopened.length > 0);
});
