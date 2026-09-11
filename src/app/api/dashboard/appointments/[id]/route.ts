import { NextResponse } from "next/server";
import { z } from "zod";
import { mapCoreAppointment } from "@/lib/dashboard-view";
import { dentalRepository } from "@/lib/data/repository";
import { DEMO_CLINIC_ID } from "@/lib/data/seed";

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
  const { id } = await params;
  const parsed = patchSchema.safeParse(await request.json());
  if (!parsed.success) {
    return NextResponse.json({ error: "Проверьте заметку или статус записи." }, { status: 400 });
  }
  try {
    const appointment = dentalRepository.updateAppointment(DEMO_CLINIC_ID, id, {
      ...parsed.data,
      notes: parsed.data.notes === "" ? null : parsed.data.notes,
    });
    return NextResponse.json(mapCoreAppointment(appointment));
  } catch {
    return NextResponse.json({ error: "Запись не найдена." }, { status: 404 });
  }
}
