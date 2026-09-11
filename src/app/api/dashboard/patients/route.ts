import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { dentalRepository } from "@/lib/data/repository";
import { DEMO_CLINIC_ID } from "@/lib/data/seed";
import { listDashboardPatients, mapCorePatient } from "@/lib/dashboard-view";

export const dynamic = "force-dynamic";

const patientInputSchema = z.object({
  name: z.string().trim().min(1).max(120),
  phone: z.string().trim().min(5).max(32),
  birthDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .nullable()
    .optional(),
  notes: z.string().trim().max(2000).nullable().optional(),
});

export async function GET(request: NextRequest) {
  const query = request.nextUrl.searchParams.get("query")?.trim().toLocaleLowerCase("ru-RU");
  const patients = listDashboardPatients();
  if (!query) return NextResponse.json(patients);

  const digits = query.replace(/\D/g, "");
  return NextResponse.json(
    patients.filter(
      (patient) =>
        patient.name.toLocaleLowerCase("ru-RU").includes(query) ||
        (digits.length >= 3 && patient.phone.replace(/\D/g, "").includes(digits)),
    ),
  );
}

export async function POST(request: NextRequest) {
  const parsed = patientInputSchema.safeParse(await request.json());
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Проверьте имя и телефон пациента." },
      { status: 400 },
    );
  }

  try {
    const created = dentalRepository.createPatient(DEMO_CLINIC_ID, parsed.data);
    return NextResponse.json(mapCorePatient(created), { status: 201 });
  } catch (cause) {
    const message = cause instanceof Error ? cause.message : "Не удалось добавить пациента";
    // A duplicate phone is the expected conflict, not a server error.
    const status = message.includes("уже есть") ? 409 : 400;
    return NextResponse.json({ error: `${message}.` }, { status });
  }
}
