import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { dentalRepository } from "@/lib/data/repository";
import { PRIMARY_CLINIC_ID } from "@/lib/data/clinic";
import { GET as listRoute, POST as createRoute } from "@/app/api/dashboard/appointments/route";
import { installDemoClinic, signedInCookie } from "./fixtures";

/**
 * Ручная запись из админки.
 *
 * Пациент не всегда пишет в WhatsApp — он звонит или приходит. Такой приём
 * обязан занимать время в календаре, иначе агент предложит тот же слот
 * следующему написавшему и в клинику придут двое на одно кресло.
 */

// Демо-клиника живёт в Asia/Almaty (UTC+5): 10:00 у неё — это 05:00 UTC.
const CLINIC_UTC_OFFSET_HOURS = 5;

/**
 * Ближайший понедельник не раньше чем через неделю.
 *
 * Демо-клиника работает пн–пт, а её готовые записи стоят на завтра. Отступ в
 * неделю уводит тест и от выходных, и от занятого времени, поэтому он не
 * начинает падать в зависимости от дня запуска.
 */
function workingDate(): string {
  const date = new Date();
  date.setUTCHours(12, 0, 0, 0);
  date.setUTCDate(date.getUTCDate() + 7);
  while (date.getUTCDay() !== 1) {
    date.setUTCDate(date.getUTCDate() + 1);
  }
  return date.toISOString().slice(0, 10);
}

const DATE = workingDate();

async function createRequest(body: unknown, cookie?: string) {
  return createRoute(
    new Request("https://example.test/api/dashboard/appointments", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        ...(cookie === undefined ? {} : { cookie }),
      },
      body: JSON.stringify(body),
    }),
  );
}

function validInput(overrides: Record<string, unknown> = {}) {
  return {
    patientName: "Асель Досжанова",
    patientPhone: "+7 700 111 22 33",
    serviceId: "service_consultation",
    date: DATE,
    time: "10:00",
    notes: "Записана по телефону, просила напомнить накануне.",
    ...overrides,
  };
}

beforeEach(() => {
  installDemoClinic();
});

test("запись создаётся подтверждённой, с источником admin и попадает в календарь", async () => {
  const cookie = await signedInCookie();
  const response = await createRequest(validInput(), cookie);
  assert.equal(response.status, 201);

  const created = (await response.json()) as {
    id: string;
    patientName: string;
    status: string;
    source: string;
    start: string;
    end: string;
    notes: string | null;
  };
  assert.equal(created.status, "confirmed");
  // В модели админки whatsapp — «agent», всё остальное — «manual».
  assert.equal(created.source, "manual");
  assert.equal(created.patientName, "Асель Досжанова");
  // Время введено местное, в календарь оно должно встать с поправкой на пояс
  // клиники, а не на пояс браузера администратора.
  const expectedHour = String(10 - CLINIC_UTC_OFFSET_HOURS).padStart(2, "0");
  assert.equal(created.start, `${DATE}T${expectedHour}:00:00.000Z`);
  // Длительность взята из услуги: консультация — 30 минут.
  assert.equal(
    new Date(created.end).getTime() - new Date(created.start).getTime(),
    30 * 60_000,
  );

  const listed = (await (await listRoute(
    new Request("https://example.test/api/dashboard/appointments", { headers: { cookie } }),
  )).json()) as Array<{ id: string }>;
  assert.ok(listed.some((item) => item.id === created.id));
});

test("телефон приводится к одному виду — иначе один пациент станет двумя", async () => {
  const cookie = await signedInCookie();
  const response = await createRequest(
    validInput({ patientPhone: "8 (700) 111-22-33" }),
    cookie,
  );
  assert.equal(response.status, 201);

  const stored = (await dentalRepository.listAppointments(PRIMARY_CLINIC_ID)).find(
    (item) => item.patientName === "Асель Досжанова",
  );
  assert.equal(stored?.patientPhone, "77001112233");
});

test("время вне рабочих часов не сохраняется", async () => {
  const cookie = await signedInCookie();
  const response = await createRequest(validInput({ time: "20:00" }), cookie);
  assert.equal(response.status, 409);
  const { error } = (await response.json()) as { error: string };
  assert.match(error, /не работает|не принимает/);
});

test("приём на перерыве не сохраняется", async () => {
  const cookie = await signedInCookie();
  const response = await createRequest(validInput({ time: "13:00" }), cookie);
  assert.equal(response.status, 409);
  const { error } = (await response.json()) as { error: string };
  assert.match(error, /перерыв/);
});

test("выходной клиники закрыт для ручной записи", async () => {
  const cookie = await signedInCookie();
  await dentalRepository.addAvailabilityException(PRIMARY_CLINIC_ID, {
    type: "day_off",
    startDate: DATE,
    endDate: DATE,
    reason: "Санитарный день",
  });

  const response = await createRequest(validInput(), cookie);
  assert.equal(response.status, 409);
  const { error } = (await response.json()) as { error: string };
  assert.match(error, /Санитарный день/);
});

test("пересечение с существующим приёмом отклоняется", async () => {
  const cookie = await signedInCookie();
  assert.equal((await createRequest(validInput(), cookie)).status, 201);

  // Второй приём начинается внутри первого: консультация занимает 10:00–10:30.
  const response = await createRequest(validInput({ time: "10:00" }), cookie);
  assert.equal(response.status, 409);
  const { error } = (await response.json()) as { error: string };
  assert.match(error, /занято/);
});

test("когда врачи заведены, запись без врача не принимается", async () => {
  const cookie = await signedInCookie();
  await dentalRepository.upsertStaff(PRIMARY_CLINIC_ID, {
    id: "staff_orthodontist",
    clinicId: PRIMARY_CLINIC_ID,
    firstName: "Дана",
    lastName: "Сериковна",
    specialty: "Ортодонт",
    isActive: true,
    scheduleMode: "clinic",
    schedule: [],
    services: [{ serviceId: "service_consultation", priceType: null, priceFrom: null, priceTo: null, durationMinutes: null }],
    createdAt: new Date().toISOString(),
  });

  const withoutStaff = await createRequest(validInput(), cookie);
  assert.equal(withoutStaff.status, 409);
  assert.match(((await withoutStaff.json()) as { error: string }).error, /Выберите врача/);

  const withStaff = await createRequest(
    validInput({ staffId: "staff_orthodontist" }),
    cookie,
  );
  assert.equal(withStaff.status, 201);
});

test("врач, не оказывающий услугу, к записи не допускается", async () => {
  const cookie = await signedInCookie();
  await dentalRepository.upsertStaff(PRIMARY_CLINIC_ID, {
    id: "staff_surgeon",
    clinicId: PRIMARY_CLINIC_ID,
    firstName: "Ерлан",
    lastName: "Бекович",
    specialty: "Хирург",
    isActive: true,
    scheduleMode: "clinic",
    schedule: [],
    services: [{ serviceId: "service_extraction", priceType: null, priceFrom: null, priceTo: null, durationMinutes: null }],
    createdAt: new Date().toISOString(),
  });

  const response = await createRequest(
    validInput({ staffId: "staff_surgeon" }),
    cookie,
  );
  assert.equal(response.status, 409);
  assert.match(((await response.json()) as { error: string }).error, /не оказывает/);
});

test("несуществующая услуга и кривой телефон отклоняются до записи", async () => {
  const cookie = await signedInCookie();

  const noService = await createRequest(validInput({ serviceId: "service_нет" }), cookie);
  assert.equal(noService.status, 400);

  const badPhone = await createRequest(validInput({ patientPhone: "+7 7** *** 12 48" }), cookie);
  assert.equal(badPhone.status, 400);

  const emptyName = await createRequest(validInput({ patientName: "" }), cookie);
  assert.equal(emptyName.status, 400);
});

test("без входа запись не создаётся", async () => {
  const response = await createRequest(validInput());
  assert.equal(response.status, 401);
  assert.equal((await dentalRepository.listAppointments(PRIMARY_CLINIC_ID)).length, 2);
});

/**
 * Отказ 409 несёт не только фразу, но и разбор: форма записи собирает из него
 * объяснение «чьё это время» и кнопки со свободными окнами. Без разбора
 * администратор у стойки читал бы «время занято» и подбирал новое наугад.
 */
test("занятое время объясняет, чей это приём и когда освободится", async () => {
  const cookie = await signedInCookie();
  assert.equal((await createRequest(validInput(), cookie)).status, 201);

  const response = await createRequest(
    validInput({ patientName: "Марат Сейтжанов", time: "10:00" }),
    cookie,
  );
  assert.equal(response.status, 409);

  const body = (await response.json()) as {
    conflict: { kind: string; at: string; until: string; patientName: string } | null;
    suggestions: Array<{ time: string }>;
  };
  assert.equal(body.conflict?.kind, "busy");
  assert.equal(body.conflict?.at, "10:00");
  assert.equal(body.conflict?.until, "10:30");
  assert.equal(body.conflict?.patientName, "Асель Досжанова");

  // Освободившееся время должно быть среди предложенных: администратор
  // подставляет его одним нажатием, не считая длительность в уме.
  // Окна предлагаются после занятого времени: пациент уже назвал часть дня, и
  // утреннее окно в ответ на «хочу к обеду» ему не подходит.
  assert.ok(body.suggestions.length > 0);
  assert.ok(body.suggestions.every((slot) => slot.time > "10:00"));
});

test("перерыв и выходной приходят таким же разбором, как занятое время", async () => {
  const cookie = await signedInCookie();

  const atBreak = await createRequest(validInput({ time: "13:00" }), cookie);
  const breakBody = (await atBreak.json()) as {
    conflict: { kind: string; start: string; end: string } | null;
  };
  assert.equal(breakBody.conflict?.kind, "break");
  assert.equal(breakBody.conflict?.start, "13:00");

  await dentalRepository.addAvailabilityException(PRIMARY_CLINIC_ID, {
    type: "day_off",
    startDate: DATE,
    endDate: DATE,
    reason: "Санитарный день",
  });
  const dayOff = await createRequest(validInput(), cookie);
  const dayOffBody = (await dayOff.json()) as {
    conflict: { kind: string; reason: string | null } | null;
  };
  assert.equal(dayOffBody.conflict?.kind, "closed");
  assert.equal(dayOffBody.conflict?.reason, "Санитарный день");
});
