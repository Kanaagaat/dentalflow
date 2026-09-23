/**
 * Проверка ввода в маршрутах админки.
 *
 * Найдено аудитом: битый JSON, время «99:99» или длительность услуги 300
 * минут доходили до базы и возвращали 500 без объяснения; снять направление
 * к партнёру с услуги было невозможно — `null` подменялся старым значением;
 * возврат отменённой записи на занятое время отвечал «запись не найдена».
 */

import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { PATCH as patchService } from "@/app/api/dashboard/services/[id]/route";
import { POST as addException } from "@/app/api/dashboard/schedule/exceptions/route";
import { PATCH as patchAppointment } from "@/app/api/dashboard/appointments/[id]/route";
import { dentalRepository } from "@/lib/data/repository";
import { PRIMARY_CLINIC_ID } from "@/lib/data/clinic";
import { installDemoClinic, signedInCookie } from "./fixtures";

let cookie = "";

beforeEach(async () => {
  installDemoClinic();
  cookie = await signedInCookie();
});

function jsonRequest(url: string, method: string, body: string) {
  return new Request(`https://example.test${url}`, {
    method,
    headers: { cookie, "content-type": "application/json" },
    body,
  }) as never;
}

const params = (id: string) => ({ params: Promise.resolve({ id }) });

test("битый JSON — это 400, а не ошибка сервера", async () => {
  const response = await patchService(
    jsonRequest("/api/dashboard/services/service_therapy", "PATCH", "{не json"),
    params("service_therapy"),
  );
  assert.equal(response.status, 400);
});

test("невозможное время и перевёрнутый интервал отклоняются до базы", async () => {
  for (const range of [{ start: "99:99", end: "10:00" }, { start: "18:00", end: "09:00" }]) {
    const response = await addException(
      jsonRequest(
        "/api/dashboard/schedule/exceptions",
        "POST",
        JSON.stringify({ date: "2030-09-02", type: "time_block", range, reason: "" }),
      ),
    );
    assert.equal(response.status, 400, JSON.stringify(range));
  }
});

test("длительность услуги больше, чем принимает база, отклоняется", async () => {
  const response = await patchService(
    jsonRequest(
      "/api/dashboard/services/service_therapy",
      "PATCH",
      JSON.stringify({ durationMinutes: 300 }),
    ),
    params("service_therapy"),
  );
  assert.equal(response.status, 400);
});

test("направление к партнёру снимается, когда услугу снова оказывают сами", async () => {
  const withReferral = await patchService(
    jsonRequest(
      "/api/dashboard/services/service_therapy",
      "PATCH",
      JSON.stringify({
        isActive: false,
        referral: { specialistName: "Партнёр", phone: "+7 700 000 00 11", message: "Направляем" },
      }),
    ),
    params("service_therapy"),
  );
  assert.equal(withReferral.status, 200);

  const cleared = await patchService(
    jsonRequest(
      "/api/dashboard/services/service_therapy",
      "PATCH",
      JSON.stringify({ isActive: true, durationMinutes: 60, referral: null }),
    ),
    params("service_therapy"),
  );
  assert.equal(cleared.status, 200);
  const service = (await dentalRepository.listServices(PRIMARY_CLINIC_ID)).find(
    (item) => item.id === "service_therapy",
  );
  assert.equal(service?.referral, null);
});

test("вернуть отменённую запись на занятое время — конфликт, а не «не найдена»", async () => {
  const startsAt = "2030-09-02T05:00:00.000Z";
  const endsAt = "2030-09-02T05:30:00.000Z";
  const cancelled = await dentalRepository.createAppointment(PRIMARY_CLINIC_ID, {
    patientName: "Первый",
    patientPhone: "77001110001",
    serviceId: "service_consultation",
    startsAt,
    endsAt,
    source: "admin",
  });
  await dentalRepository.updateAppointment(PRIMARY_CLINIC_ID, cancelled.id, { status: "cancelled" });
  await dentalRepository.createAppointment(PRIMARY_CLINIC_ID, {
    patientName: "Второй",
    patientPhone: "77001110002",
    serviceId: "service_consultation",
    startsAt,
    endsAt,
    source: "admin",
  });

  const response = await patchAppointment(
    jsonRequest(
      `/api/dashboard/appointments/${cancelled.id}`,
      "PATCH",
      JSON.stringify({ status: "confirmed" }),
    ),
    params(cancelled.id),
  );
  assert.equal(response.status, 409);
});
