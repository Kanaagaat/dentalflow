import { NextResponse } from "next/server";
import { listDashboardAppointments, loadAppointmentLookup, mapCoreAppointment } from "@/lib/dashboard-view";
import { dentalRepository } from "@/lib/data/repository";
import {
  checkAppointmentSlot,
  clinicDateTime,
  listAvailableSlots,
} from "@/lib/booking/slots";
import { isDialablePhone, phoneKey } from "@/lib/data/phone";
import { serviceForStaff, staffForService, staffLabel } from "@/lib/staff/roster";
import { scheduleAppointmentReminder } from "@/lib/reminders/queue";
import { appointmentInputSchema } from "../_schemas";
import { requireSession } from "@/lib/auth/guard"

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const { user, denied } = await requireSession(request)
  if (denied) return denied

  return NextResponse.json(await listDashboardAppointments(user.clinicId));
}

/**
 * Запись, заведённая администратором вручную.
 *
 * Пациент не всегда пишет в WhatsApp: он звонит или приходит в клинику. Без
 * этого маршрута такие приёмы не попадали в календарь, а значит и не занимали
 * время — агент предлагал бы занятый слот следующему написавшему.
 *
 * Проверка расписания идёт до записи, чтобы назвать причину по-русски, но
 * последнее слово остаётся за базой: вебхук и админка пишут параллельно, и
 * между проверкой и вставкой остаётся окно на двойную запись.
 */
export async function POST(request: Request) {
  const { user, denied } = await requireSession(request)
  if (denied) return denied

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Некорректный запрос." }, { status: 400 });
  }

  const parsed = appointmentInputSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Проверьте имя и телефон пациента, услугу, врача, дату и время." },
      { status: 400 },
    );
  }
  const input = parsed.data;

  if (!isDialablePhone(input.patientPhone)) {
    return NextResponse.json(
      { error: "Телефон пациента не годится для связи — проверьте номер." },
      { status: 400 },
    );
  }

  const clinicId = user.clinicId;
  const [clinic, services, staff] = await Promise.all([
    dentalRepository.getClinic(clinicId),
    dentalRepository.listServices(clinicId),
    dentalRepository.listStaff(clinicId),
  ]);

  const service = services.find((item) => item.id === input.serviceId);
  if (!service) {
    return NextResponse.json({ error: "Услуга не найдена." }, { status: 400 });
  }

  const provider = input.staffId
    ? (staff.find((item) => item.id === input.staffId) ?? null)
    : null;
  if (input.staffId && !provider) {
    return NextResponse.json({ error: "Врач не найден." }, { status: 400 });
  }

  // Длительность врача важнее общей: у ортодонта тот же осмотр может занимать
  // час вместо получаса, и запись «по каталогу» перекрыла бы его следующий приём.
  const effective = serviceForStaff(service, provider, clinic.pricingMode);
  const durationMinutes = input.durationMinutes ?? effective.durationMinutes;

  const startsAt = clinicDateTime(input.date, input.time, clinic.timezone);
  if (Number.isNaN(startsAt.getTime())) {
    return NextResponse.json({ error: "Некорректная дата или время." }, { status: 400 });
  }
  const endsAt = new Date(startsAt.getTime() + durationMinutes * 60_000);

  const check = await checkAppointmentSlot(clinicId, {
    staffId: input.staffId ?? null,
    serviceId: input.serviceId,
    startsAt: startsAt.toISOString(),
    endsAt: endsAt.toISOString(),
  });
  if (!check.ok) {
    // Отказ без альтернативы заставляет администратора угадывать время, пока
    // пациент ждёт на линии: вместе с причиной отдаём ближайшие свободные окна
    // того же дня — их администратор предлагает одним нажатием.
    const sameDay = await listAvailableSlots(clinicId, durationMinutes, 6, input.date, {
      serviceId: input.serviceId,
      staffId: input.staffId ?? null,
      dateOnly: true,
      // Длительность уже выбрана: своя у врача или указанная администратором.
      fixedDuration: true,
    });
    // Сначала то, что позже выбранного времени: пациент уже сказал «хочу к
    // обеду», и утреннее окно ему предлагать бессмысленно. Утро остаётся в
    // конце списка на случай, если после отказа впереди ничего нет.
    const after = sameDay.filter((slot) => slot.startsAt >= startsAt.toISOString());
    const before = sameDay.filter((slot) => slot.startsAt < startsAt.toISOString());
    const free = [...after, ...before].slice(0, 3);
    const clock = new Intl.DateTimeFormat("ru-RU", {
      timeZone: clinic.timezone,
      hour: "2-digit",
      minute: "2-digit",
    });
    const otherStaff = staffForService(
      staff.filter((item) => item.isActive && item.id !== input.staffId),
      input.serviceId,
    );

    return NextResponse.json(
      {
        error: check.reason,
        conflict: check.conflict ?? null,
        suggestions: free.map((slot) => ({
          time: clock.format(new Date(slot.startsAt)),
          staffId: slot.staffId,
          staffName: slot.staffName ?? null,
        })),
        otherStaff: otherStaff.map((item) => ({
          id: item.id,
          name: staffLabel(item),
        })),
      },
      { status: 409 },
    );
  }

  try {
    const appointment = await dentalRepository.createAppointment(clinicId, {
      patientName: input.patientName,
      // Один формат номера на всю админку: иначе один пациент,
      // записанный по телефону и написавший в WhatsApp, станет двумя.
      patientPhone: phoneKey(input.patientPhone),
      serviceId: input.serviceId,
      staffId: input.staffId ?? null,
      startsAt: startsAt.toISOString(),
      endsAt: endsAt.toISOString(),
      source: "admin",
      notes: input.notes || null,
    });
    await scheduleAppointmentReminder(clinicId, appointment);

    return NextResponse.json(
      mapCoreAppointment(appointment, await loadAppointmentLookup(clinicId)),
      { status: 201 },
    );
  } catch (error) {
    // «Это время уже занято» приходит от ограничения базы: между проверкой выше
    // и вставкой слот мог занять агент.
    const message = error instanceof Error ? error.message : "";
    if (message.includes("занято")) {
      return NextResponse.json(
        { error: "Это время только что заняли. Выберите другое." },
        { status: 409 },
      );
    }
    throw error;
  }
}
