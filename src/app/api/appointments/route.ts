import { NextResponse } from "next/server";
import { z } from "zod";
import { dentalRepository } from "@/lib/data/repository";
import { DEMO_CLINIC_ID } from "@/lib/data/seed";

const appointmentSchema = z.object({
  patientName: z.string().min(2),
  patientPhone: z.string().min(5),
  serviceId: z.string(),
  startsAt: z.string().datetime(),
  endsAt: z.string().datetime(),
  source: z.enum(["whatsapp", "admin", "simulator"]).default("admin"),
  notes: z.string().max(2000).nullable().optional(),
});

export async function GET() {
  return NextResponse.json(dentalRepository.listAppointments(DEMO_CLINIC_ID));
}

export async function POST(request: Request) {
  const parsed = appointmentSchema.safeParse(await request.json());
  if (!parsed.success) {
    return NextResponse.json({ error: "Некорректные данные", details: parsed.error.flatten() }, { status: 400 });
  }
  try {
    const created = dentalRepository.createAppointment(DEMO_CLINIC_ID, parsed.data);
    return NextResponse.json(created, { status: 201 });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Не удалось создать запись" },
      { status: 409 },
    );
  }
}
