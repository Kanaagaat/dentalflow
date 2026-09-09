import { NextResponse } from "next/server";
import { z } from "zod";
import { loadAppointmentLookup, mapCoreAppointment } from "@/lib/dashboard-view";
import { dentalRepository } from "@/lib/data/repository";
import { requireSession } from "@/lib/auth/guard"

const patchSchema = z
  .object({
    notes: z.string().trim().max(2000).nullable().optional(),
    status: z.enum(["confirmed", "pending", "cancelled"]).optional(),
  })
  .refine((value) => value.notes !== undefined || value.status !== undefined);

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { user, denied } = await requireSession(request)
  if (denied) return denied

  const { id } = await params;
  const parsed = patchSchema.safeParse(await request.json());
  if (!parsed.success) {
    return NextResponse.json({ error: "Проверьте заметку или статус записи." }, { status: 400 });
  }
  try {
    const appointment = await dentalRepository.updateAppointment(user.clinicId, id, {
      ...parsed.data,
      notes: parsed.data.notes === "" ? null : parsed.data.notes,
    });
    return NextResponse.json(mapCoreAppointment(appointment, await loadAppointmentLookup(user.clinicId)));
  } catch {
    return NextResponse.json({ error: "Запись не найдена." }, { status: 404 });
  }
}
