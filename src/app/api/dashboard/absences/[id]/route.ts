import { NextResponse } from "next/server";
import { requireSession } from "@/lib/auth/guard";
import { endStaffAbsence } from "@/lib/booking/absences";
import { scheduleUpcomingReminders } from "@/lib/reminders/queue";

export async function DELETE(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { user, denied } = await requireSession(request);
  if (denied) return denied;

  const { id } = await params;
  if (!(await endStaffAbsence(user.clinicId, id))) {
    return NextResponse.json({ error: "Отсутствие не найдено." }, { status: 404 });
  }
  // Пока врач «отсутствовал», будильники на его записи не ставились: ставим
  // их теперь, а не ждём очередного тика планировщика.
  await scheduleUpcomingReminders(user.clinicId).catch((error) =>
    console.error("[absences] будильники не поставлены", error),
  );
  return new NextResponse(null, { status: 204 });
}
