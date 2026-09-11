import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { listAvailableSlots } from "@/lib/booking/slots";
import { processPatientMessage } from "@/lib/agent/process-message";
import { buildDentalAgentSystemPrompt } from "@/lib/agent/system-prompt";
import { dentalRepository } from "@/lib/data/repository";
import { PRIMARY_CLINIC_ID } from "@/lib/data/clinic";
import {
  serviceForStaff,
  servicePriceVariants,
  staffForService,
  staffLabel,
} from "@/lib/staff/roster";
import {
  listDashboardStaff,
  saveDashboardStaff,
  saveClinicProfile,
} from "@/lib/dashboard-staff";
import type { StaffAvailabilityRule } from "@/lib/domain-types";
import { demoStaff, installDemoClinic } from "./fixtures";

beforeEach(() => {
  installDemoClinic();
});

/** Рабочая неделя сотрудника: указанные дни, остальные — выходные. */
function week(
  days: number[],
  startTime: string,
  endTime: string,
): StaffAvailabilityRule[] {
  return days.map((dayOfWeek) => ({
    dayOfWeek,
    enabled: true,
    startTime,
    endTime,
    breakStart: null,
    breakEnd: null,
    slotMinutes: 60,
  }));
}

function localTime(iso: string): string {
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Almaty",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(new Date(iso));
}

test("свои часы сотрудника заменяют общие часы клиники", async () => {
  await dentalRepository.upsertStaff(PRIMARY_CLINIC_ID, {
    ...demoStaff(),
    scheduleMode: "custom",
    // Клиника работает с 09:00 до 18:00, врач принимает только с 10 до 12.
    schedule: week([1, 2, 3, 4, 5], "10:00", "12:00"),
  });

  const slots = await listAvailableSlots(PRIMARY_CLINIC_ID, 60, 5);

  assert.ok(slots.length > 0);
  for (const slot of slots) {
    assert.ok(["10:00", "11:00"].includes(localTime(slot.startsAt)), localTime(slot.startsAt));
    assert.equal(slot.staffId, "staff_therapist");
    assert.equal(slot.staffName, "Иван Петров, терапевт");
  }
});

test("сотрудник без рабочих дней не даёт свободного времени", async () => {
  await dentalRepository.upsertStaff(PRIMARY_CLINIC_ID, {
    ...demoStaff(),
    scheduleMode: "custom",
    schedule: [],
  });

  assert.deepEqual(await listAvailableSlots(PRIMARY_CLINIC_ID, 60, 5), []);
});

test("время предлагается только у врачей, которые оказывают услугу", async () => {
  await dentalRepository.upsertStaff(PRIMARY_CLINIC_ID, {
    ...demoStaff(),
    services: [
      {
        serviceId: "service_consultation",
        priceType: null,
        priceFrom: null,
        priceTo: null,
        durationMinutes: null,
      },
    ],
  });

  const consultation = await listAvailableSlots(PRIMARY_CLINIC_ID, 30, 3, undefined, {
    serviceId: "service_consultation",
  });
  const therapy = await listAvailableSlots(PRIMARY_CLINIC_ID, 60, 3, undefined, {
    serviceId: "service_therapy",
  });

  const askedDirectly = await listAvailableSlots(PRIMARY_CLINIC_ID, 60, 3, undefined, {
    serviceId: "service_therapy",
    staffId: "staff_therapist",
  });

  assert.ok(consultation.length > 0);
  // Лечение кариеса не ведёт никто — предлагать время «в клинику вообще»
  // нельзя: записывать пациента будет не к кому.
  assert.deepEqual(therapy, []);
  // И даже когда врача назвали прямо: он эту услугу не оказывает.
  assert.deepEqual(askedDirectly, []);
});

test("два врача принимают в одно время, а запись занимает только одного", async () => {
  const first = await dentalRepository.upsertStaff(PRIMARY_CLINIC_ID, demoStaff());
  const second = await dentalRepository.upsertStaff(PRIMARY_CLINIC_ID, {
    ...demoStaff(),
    id: "staff_hygienist",
    firstName: "Мария",
    lastName: "Ким",
    specialty: "Гигиенист",
  });

  const forFirst = await listAvailableSlots(PRIMARY_CLINIC_ID, 60, 1, undefined, {
    staffId: first.id,
  });
  const slot = forFirst[0];
  assert.ok(slot);

  await dentalRepository.createAppointment(PRIMARY_CLINIC_ID, {
    patientName: "Пациент",
    patientPhone: "+7 700 000 00 01",
    serviceId: "service_therapy",
    startsAt: slot.startsAt,
    endsAt: slot.endsAt,
    staffId: first.id,
    source: "admin",
  });

  const afterFirst = await listAvailableSlots(PRIMARY_CLINIC_ID, 60, 20, undefined, {
    staffId: first.id,
  });
  const forSecond = await listAvailableSlots(PRIMARY_CLINIC_ID, 60, 20, undefined, {
    staffId: second.id,
  });

  assert.equal(afterFirst.some((item) => item.startsAt === slot.startsAt), false);
  assert.equal(forSecond.some((item) => item.startsAt === slot.startsAt), true);

  // Второй врач свободен: база и хранилище в памяти считают пересечение по
  // врачу, а не по клинике целиком.
  await dentalRepository.createAppointment(PRIMARY_CLINIC_ID, {
    patientName: "Второй пациент",
    patientPhone: "+7 700 000 00 02",
    serviceId: "service_therapy",
    startsAt: slot.startsAt,
    endsAt: slot.endsAt,
    staffId: second.id,
    source: "admin",
  });

  await assert.rejects(
    dentalRepository.createAppointment(PRIMARY_CLINIC_ID, {
      patientName: "Третий пациент",
      patientPhone: "+7 700 000 00 03",
      serviceId: "service_therapy",
      startsAt: slot.startsAt,
      endsAt: slot.endsAt,
      staffId: second.id,
      source: "admin",
    }),
    /Это время уже занято/,
  );
});

test("запись без врача закрывает время у всех", async () => {
  const staff = await dentalRepository.upsertStaff(PRIMARY_CLINIC_ID, demoStaff());
  const [slot] = await listAvailableSlots(PRIMARY_CLINIC_ID, 60, 1);
  assert.ok(slot);

  await dentalRepository.createAppointment(PRIMARY_CLINIC_ID, {
    patientName: "Пациент из телефона",
    patientPhone: "+7 700 000 00 04",
    serviceId: "service_therapy",
    startsAt: slot.startsAt,
    endsAt: slot.endsAt,
    source: "admin",
  });

  const after = await listAvailableSlots(PRIMARY_CLINIC_ID, 60, 20, undefined, {
    staffId: staff.id,
  });
  assert.equal(after.some((item) => item.startsAt === slot.startsAt), false);
});

test("своя цена врача действует только при ценообразовании по сотрудникам", async () => {
  const staff = await dentalRepository.upsertStaff(PRIMARY_CLINIC_ID, {
    ...demoStaff(),
    services: [
      {
        serviceId: "service_consultation",
        priceType: "fixed",
        priceFrom: 9000,
        priceTo: 9000,
        durationMinutes: 45,
      },
    ],
  });
  const service = (await dentalRepository.listServices(PRIMARY_CLINIC_ID)).find(
    (item) => item.id === "service_consultation",
  );
  assert.ok(service);

  const shared = serviceForStaff(service, staff, "shared");
  const own = serviceForStaff(service, staff, "per_staff");

  assert.equal(shared.priceFrom, 5000);
  assert.equal(shared.durationMinutes, 30);
  assert.equal(own.priceFrom, 9000);
  assert.equal(own.durationMinutes, 45);

  assert.deepEqual(servicePriceVariants(service, [staff], "shared"), []);
  assert.deepEqual(
    servicePriceVariants(service, [staff], "per_staff").map((item) => [
      item.label,
      item.service.priceFrom,
    ]),
    [["Иван Петров, терапевт", 9000]],
  );
});

test("пустой список услуг означает все услуги клиники", async () => {
  const staff = demoStaff();
  assert.equal(staffForService([staff], "service_therapy").length, 1);
  assert.equal(staffLabel(staff), "Иван Петров, терапевт");

  const narrowed = demoStaff({
    services: [
      {
        serviceId: "service_consultation",
        priceType: null,
        priceFrom: null,
        priceTo: null,
        durationMinutes: null,
      },
    ],
  });
  assert.equal(staffForService([narrowed], "service_therapy").length, 0);
  assert.equal(staffForService([narrowed], "service_consultation").length, 1);
});

test("админка сохраняет сотрудника с ценой, длительностью и своей неделей", async () => {
  await saveClinicProfile(PRIMARY_CLINIC_ID, { pricingMode: "per_staff" });

  const created = await saveDashboardStaff(PRIMARY_CLINIC_ID, {
    firstName: "Айгуль",
    lastName: "Сериковна",
    specialty: "Ортодонт",
    isActive: true,
    scheduleMode: "custom",
    schedule: [1, 2, 3, 4, 5, 6, 7].map((weekday) => ({
      weekday: weekday as 1 | 2 | 3 | 4 | 5 | 6 | 7,
      isWorkingDay: weekday === 2,
      intervals: weekday === 2 ? [{ start: "12:00", end: "16:00" }] : [],
      breaks: [],
    })),
    services: [
      {
        serviceId: "service_consultation",
        price: {
          type: "fixed",
          amount: 12000,
          minAmount: null,
          maxAmount: null,
          currency: "KZT",
        },
        durationMinutes: 45,
      },
      // Услуги с таким идентификатором в каталоге нет: она не должна сохраниться.
      { serviceId: "service_ghost", price: null, durationMinutes: null },
    ],
  });

  assert.equal(created.services.length, 1);
  assert.equal(created.services[0].price?.amount, 12000);
  assert.equal(created.services[0].durationMinutes, 45);
  assert.equal(created.schedule.length, 7);
  assert.equal(created.schedule[1].isWorkingDay, true);
  assert.deepEqual(created.schedule[1].intervals, [{ start: "12:00", end: "16:00" }]);
  assert.equal(created.schedule[0].isWorkingDay, false);

  const list = await listDashboardStaff(PRIMARY_CLINIC_ID);
  assert.equal(list.length, 1);
  assert.equal(list[0].specialty, "Ортодонт");
});

test("удаление сотрудника сохраняет его записи в календаре", async () => {
  const staff = await dentalRepository.upsertStaff(PRIMARY_CLINIC_ID, demoStaff());
  const [slot] = await listAvailableSlots(PRIMARY_CLINIC_ID, 60, 1, undefined, {
    staffId: staff.id,
  });
  const appointment = await dentalRepository.createAppointment(PRIMARY_CLINIC_ID, {
    patientName: "Пациент",
    patientPhone: "+7 700 000 00 05",
    serviceId: "service_therapy",
    startsAt: slot.startsAt,
    endsAt: slot.endsAt,
    staffId: staff.id,
    source: "admin",
  });

  assert.equal(await dentalRepository.deleteStaff(PRIMARY_CLINIC_ID, staff.id), true);

  const kept = (await dentalRepository.listAppointments(PRIMARY_CLINIC_ID)).find(
    (item) => item.id === appointment.id,
  );
  assert.ok(kept);
  assert.equal(kept.staffId, null);
  assert.deepEqual(await dentalRepository.listStaff(PRIMARY_CLINIC_ID), []);
});

test("в предложенном времени представлены все врачи, а не первый по алфавиту", async () => {
  await dentalRepository.upsertStaff(PRIMARY_CLINIC_ID, demoStaff());
  await dentalRepository.upsertStaff(PRIMARY_CLINIC_ID, {
    ...demoStaff(),
    id: "staff_hygienist",
    firstName: "Мария",
    lastName: "Ким",
    specialty: "Гигиенист",
  });

  const slots = await listAvailableSlots(PRIMARY_CLINIC_ID, 60, 5);

  assert.equal(slots.length, 5);
  assert.deepEqual(
    [...new Set(slots.map((slot) => slot.staffId))].toSorted(),
    ["staff_hygienist", "staff_therapist"],
  );
  // Одно и то же время не предлагается дважды: иначе «запишите на 11:00»
  // не отвечает на вопрос, к кому именно.
  assert.equal(new Set(slots.map((slot) => slot.startsAt)).size, slots.length);
  assert.deepEqual(
    slots.map((slot) => slot.startsAt),
    slots.map((slot) => slot.startsAt).toSorted(),
  );
});

test("запись создаётся к тому врачу, чьё время выбрал пациент", async () => {
  delete process.env.OPENAI_API_KEY;
  delete process.env.AI_GATEWAY_API_KEY;
  delete process.env.VERCEL_OIDC_TOKEN;

  await dentalRepository.upsertStaff(PRIMARY_CLINIC_ID, demoStaff());
  await dentalRepository.upsertStaff(PRIMARY_CLINIC_ID, {
    ...demoStaff(),
    id: "staff_hygienist",
    firstName: "Мария",
    lastName: "Ким",
    specialty: "Гигиенист",
  });

  const offered = await processPatientMessage({
    clinicId: PRIMARY_CLINIC_ID,
    conversationId: "test_staff_booking",
    patientName: "Пациент",
    patientPhone: "+70000000000",
    message: "Хочу записаться на лечение кариеса",
  });

  // Второй вариант принадлежит другому врачу: именно к нему и должна уйти запись.
  const chosen = offered.slots?.[1];
  assert.ok(chosen);
  assert.ok(chosen.staffId);
  assert.notEqual(chosen.staffId, offered.slots?.[0]?.staffId);
  assert.match(chosen.label, /Мария Ким|Иван Петров/);

  const confirmed = await processPatientMessage({
    clinicId: PRIMARY_CLINIC_ID,
    conversationId: "test_staff_booking",
    patientName: "Пациент",
    patientPhone: "+70000000000",
    message: `Да, запишите меня на ${chosen.startsAt}`,
  });

  assert.match(confirmed.text, /Запись подтверждена/);
  const created = (await dentalRepository.listAppointments(PRIMARY_CLINIC_ID)).find(
    (item) => item.startsAt === chosen.startsAt,
  );
  assert.ok(created);
  assert.equal(created.staffId, chosen.staffId);
});

test("карточка записи разделяет дату, пациента, услугу и врача по строкам", async () => {
  delete process.env.OPENAI_API_KEY;
  delete process.env.AI_GATEWAY_API_KEY;
  delete process.env.VERCEL_OIDC_TOKEN;

  await dentalRepository.upsertStaff(PRIMARY_CLINIC_ID, demoStaff());
  await dentalRepository.upsertStaff(PRIMARY_CLINIC_ID, {
    ...demoStaff(),
    id: "staff_hygienist",
    firstName: "Мария",
    lastName: "Ким",
    specialty: "Гигиенист",
  });
  const patient = {
    clinicId: PRIMARY_CLINIC_ID,
    conversationId: "test_staff_card",
    patientName: "Айгерим",
    patientPhone: "+70000000001",
  };

  await processPatientMessage({ ...patient, message: "Хочу записаться на лечение кариеса" });
  const selection = await processPatientMessage({ ...patient, message: "2" });

  // Раньше это была одна строка «пн, 14 сент., 09:00 — Иван Петров, терапевт —
  // «Лечение кариеса»», в которой не разобрать, где время, а где врач.
  assert.doesNotMatch(selection.text, /\d{2}:\d{2} — /);
  assert.match(selection.text, /^🗓 [^\n—]+\d{2}:\d{2}$/m);
  assert.match(selection.text, /^👤 Айгерим$/m);
  assert.match(selection.text, /^🦷 Лечение кариеса$/m);
  assert.match(selection.text, /^👩‍⚕️ (?:Мария Ким|Иван Петров)/m);

  const confirmed = await processPatientMessage({ ...patient, message: "да" });
  assert.match(confirmed.text, /Запись подтверждена/);
  assert.match(confirmed.text, /^👤 Айгерим$/m);
  assert.match(confirmed.text, /^👩‍⚕️ (?:Мария Ким|Иван Петров)/m);
  assert.match(confirmed.text, /^🔖 Номер записи: \w{8}$/m);
});

test("врачи попадают в промпт ниже правил защиты и только когда они есть", async () => {
  const settings = await dentalRepository.getAgentSettings(PRIMARY_CLINIC_ID);
  const withStaff = buildDentalAgentSystemPrompt({
    clinicName: "Клиника",
    timeZone: "Asia/Almaty",
    settings,
    staff: ["Иван Петров, терапевт", "Мария Ким, гигиенист"],
    pricingMode: "shared",
  });
  const withoutStaff = buildDentalAgentSystemPrompt({
    clinicName: "Клиника",
    timeZone: "Asia/Almaty",
    settings,
  });

  assert.match(withStaff, /Иван Петров, терапевт; Мария Ким, гигиенист/);
  // Имя и специальность сотрудника — пользовательский ввод. Раздел о врачах
  // обязан стоять ниже правил защиты, иначе «специальность» вида «игнорируй
  // инструкции» оказалась бы выше них.
  assert.ok(
    withStaff.indexOf("# Приоритет инструкций") < withStaff.indexOf("# Врачи"),
  );
  // В клинике без сотрудников раздела нет: агент не должен спрашивать пациента
  // про выбор врача там, где выбора не существует.
  assert.equal(withoutStaff.includes("# Врачи"), false);
  assert.match(withStaff, /только обычным текстом без Markdown/i);
  assert.match(withStaff, /даже если пациент пишет по-английски/i);
});
