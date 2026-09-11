import { NextResponse } from "next/server";
import { z } from "zod";
import { dentalRepository } from "@/lib/data/repository";
import { DEMO_CLINIC_ID } from "@/lib/data/seed";
import type { VacationPeriod } from "@/lib/types";

const vacationSchema = z.object({
  startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  endDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  reason: z.string().trim().min(2).max(300),
});

function toVacation(item: ReturnType<typeof dentalRepository.listAvailabilityExceptions>[number]): VacationPeriod {
  return {
    id: item.id,
    startDate: item.startDate,
    endDate: item.endDate,
    reason: item.reason,
  };
}

export async function GET() {
  const vacations = dentalRepository
    .listAvailabilityExceptions(DEMO_CLINIC_ID)
    .filter((item) => item.type === "vacation")
    .map(toVacation);
  return NextResponse.json(vacations);
}

export async function POST(request: Request) {
  const parsed = vacationSchema.safeParse(await request.json());
  if (!parsed.success) {
    return NextResponse.json({ error: "Укажите даты начала и окончания отпуска." }, { status: 400 });
  }
  const { startDate, endDate, reason } = parsed.data;
  const durationDays =
    (new Date(`${endDate}T12:00:00Z`).getTime() - new Date(`${startDate}T12:00:00Z`).getTime()) /
    86_400_000;
  if (durationDays < 0) {
    return NextResponse.json({ error: "Дата окончания раньше даты начала." }, { status: 400 });
  }
  if (durationDays > 180) {
    return NextResponse.json({ error: "Один период не может быть длиннее 180 дней." }, { status: 400 });
  }
  const created = dentalRepository.addAvailabilityException(DEMO_CLINIC_ID, {
    type: "vacation",
    startDate,
    endDate,
    reason,
  });
  return NextResponse.json(toVacation(created), { status: 201 });
}
