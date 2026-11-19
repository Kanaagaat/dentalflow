import { NextResponse } from "next/server";
import { z } from "zod";
import { requireSession } from "@/lib/auth/guard";
import {
  AbsenceError,
  listAbsencesWithAffected,
  markStaffAbsent,
} from "@/lib/booking/absences";
import { toAbsenceViews } from "./_dto";

const absenceSchema = z.object({
  staffId: z.string().min(1).max(200),
  startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  endDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  reason: z.string().trim().max(300).default(""),
});

export async function GET(request: Request) {
  const { user, denied } = await requireSession(request);
  if (denied) return denied;
  const items = await listAbsencesWithAffected(user.clinicId);
  return NextResponse.json(await toAbsenceViews(user.clinicId, items));
}

export async function POST(request: Request) {
  const { user, denied } = await requireSession(request);
  if (denied) return denied;

  const parsed = absenceSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "Выберите врача и укажите даты отсутствия." }, { status: 400 });
  }
  const { startDate, endDate } = parsed.data;
  const days =
    (Date.parse(`${endDate}T12:00:00Z`) - Date.parse(`${startDate}T12:00:00Z`)) / 86_400_000;
  if (days > 180) {
    return NextResponse.json({ error: "Один период не может быть длиннее 180 дней." }, { status: 400 });
  }

  try {
    const result = await markStaffAbsent(user.clinicId, parsed.data);
    const [view] = await toAbsenceViews(user.clinicId, [result]);
    return NextResponse.json(view, { status: 201 });
  } catch (error) {
    if (error instanceof AbsenceError) {
      return NextResponse.json({ error: error.message }, { status: 400 });
    }
    throw error;
  }
}
