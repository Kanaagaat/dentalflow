import { NextResponse } from "next/server";
import { z } from "zod";
import { loadAppointmentLookup, mapCoreAppointment } from "@/lib/dashboard-view";
import { dentalRepository } from "@/lib/data/repository";
import { clinicDateTime } from "@/lib/booking/slots";
import { reschedulePatientAppointment } from "@/lib/booking/appointment-changes";
import { scheduleAppointmentReminder } from "@/lib/reminders/queue";
import { requireSession } from "@/lib/auth/guard"
import { notifyAppointmentCancelled } from "@/lib/whatsapp/cancellation-notice"

const patchSchema = z
  .object({
    notes: z.string().trim().max(2000).nullable().optional(),
    status: z.enum(["confirmed", "pending", "cancelled"]).optional(),
    date: z.iso.date().optional(),
    time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/).optional(),
    staffId: z.string().min(1).max(200).nullable().optional(),
  })
  .superRefine((value, context) => {
    const changesDetails = value.notes !== undefined || value.status !== undefined;
    const reschedules = value.date !== undefined || value.time !== undefined;
    if (!changesDetails && !reschedules) {
      context.addIssue({ code: "custom", message: "Нет изменений." });
    }
    if (reschedules && (!value.date || !value.time)) {
      context.addIssue({
        code: "custom",
        message: "Для переноса нужны дата и время.",
      });
    }
  });

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { user, denied } = await requireSession(request)
  if (denied) return denied

  const { id } = await params;
  const parsed = patchSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "Проверьте заметку или статус записи." }, { status: 400 });
  }
  try {
    if (parsed.data.date && parsed.data.time) {
      const current = (await dentalRepository.listAppointments(user.clinicId)).find(
        (item) => item.id === id,
      );
      if (!current) {
        return NextResponse.json({ error: "Запись не найдена." }, { status: 404 });
      }

      const clinic = await dentalRepository.getClinic(user.clinicId);
      const startsAt = clinicDateTime(
        parsed.data.date,
        parsed.data.time,
        clinic.timezone,
      );
      const result = await reschedulePatientAppointment({
        clinicId: user.clinicId,
        patientPhone: current.patientPhone,
        appointmentId: id,
        startsAt: startsAt.toISOString(),
        staffId: parsed.data.staffId,
      });
      if (!result.ok) {
        return NextResponse.json({ error: result.reason }, { status: 409 });
      }

      const moved = (await dentalRepository.listAppointments(user.clinicId)).find(
        (item) => item.id === id,
      );
      if (!moved) {
        return NextResponse.json({ error: "Запись не найдена." }, { status: 404 });
      }
      return NextResponse.json(
        mapCoreAppointment(moved, await loadAppointmentLookup(user.clinicId)),
      );
    }

    // Статус запоминается строкой: хранилище в памяти меняет объект записи на месте.
    const statusBefore =
      parsed.data.status === "cancelled"
        ? (await dentalRepository.listAppointments(user.clinicId)).find((item) => item.id === id)
            ?.status
        : undefined;
    const appointment = await dentalRepository.updateAppointment(user.clinicId, id, {
      ...(parsed.data.notes !== undefined
        ? { notes: parsed.data.notes === "" ? null : parsed.data.notes }
        : {}),
      ...(parsed.data.status !== undefined ? { status: parsed.data.status } : {}),
    });
    // Подтверждённая из «ждёт подтверждения» или возвращённая из отменённых
    // запись ждёт напоминания; для остальных будильник не ставится.
    if (parsed.data.status !== undefined) {
      await scheduleAppointmentReminder(user.clinicId, appointment);
    }
    // Пациенту уходит сообщение только при переходе в «отменена» — повторное
    // нажатие и правка заметки ему не пишут.
    const notice =
      statusBefore && statusBefore !== "cancelled" && appointment.status === "cancelled"
        ? await notifyAppointmentCancelled(user.clinicId, appointment)
        : null;
    return NextResponse.json({
      ...mapCoreAppointment(appointment, await loadAppointmentLookup(user.clinicId)),
      ...(notice
        ? { patientNotice: notice.status === "recorded" ? "sent" : notice.reason }
        : {}),
    });
  } catch (error) {
    // Вернуть отменённую запись на занятое время не даёт ограничение базы —
    // это конфликт, а не «запись не найдена».
    if (error instanceof Error && error.message.includes("занято")) {
      return NextResponse.json(
        { error: "Это время уже занято другой записью." },
        { status: 409 },
      );
    }
    return NextResponse.json({ error: "Запись не найдена." }, { status: 404 });
  }
}
