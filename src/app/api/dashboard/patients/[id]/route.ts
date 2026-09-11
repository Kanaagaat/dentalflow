import { NextResponse } from "next/server";
import { z } from "zod";
import { dentalRepository } from "@/lib/data/repository";
import { DEMO_CLINIC_ID } from "@/lib/data/seed";
import { mapCorePatient } from "@/lib/dashboard-view";

const patchSchema = z
  .object({
    name: z.string().trim().min(1).max(120).optional(),
    phone: z.string().trim().min(5).max(32).optional(),
    birthDate: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/)
      .nullable()
      .optional(),
    notes: z.string().trim().max(2000).nullable().optional(),
  })
  .refine((value) => Object.keys(value).length > 0, {
    message: "Нечего сохранять",
  });

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  const parsed = patchSchema.safeParse(await request.json());
  if (!parsed.success) {
    return NextResponse.json({ error: "Проверьте данные пациента." }, { status: 400 });
  }

  try {
    const updated = dentalRepository.updatePatient(DEMO_CLINIC_ID, id, parsed.data);
    return NextResponse.json(mapCorePatient(updated));
  } catch (cause) {
    const message = cause instanceof Error ? cause.message : "Не удалось сохранить пациента";
    if (message.includes("не найден")) {
      return NextResponse.json({ error: "Пациент не найден." }, { status: 404 });
    }
    return NextResponse.json(
      { error: `${message}.` },
      { status: message.includes("уже есть") ? 409 : 400 },
    );
  }
}

export async function DELETE(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  const deleted = dentalRepository.deletePatient(DEMO_CLINIC_ID, id);
  if (!deleted) {
    return NextResponse.json({ error: "Пациент не найден." }, { status: 404 });
  }
  // Appointments and conversations stay: the card is a directory entry, not the
  // record of what happened.
  return new Response(null, { status: 204 });
}
