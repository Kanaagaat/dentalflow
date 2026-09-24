import { NextResponse } from "next/server";
import { secretsMatch } from "@/lib/auth/session";
import { scheduleUpcomingRemindersForAllClinics } from "@/lib/reminders/queue";
import { runReminderSweep } from "@/lib/reminders/service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Тик планировщика — страховка при будильниках из очереди.
 *
 * Точное время напоминания теперь держат будильники Vercel Queues
 * (`lib/reminders/queue.ts`). Этот адрес зовут `vercel.json` раз в сутки и
 * `.github/workflows/reminders.yml`, когда GitHub соберётся, и он делает две
 * вещи: ставит будильники записям, которые вошли в окно очереди или были
 * созданы мимо неё, и сам отправляет всё, что уже пора, — на случай, если
 * будильник не дошёл. Обработчик сам решает, кому пора слать, поэтому
 * пропущенный тик задерживает напоминание, но не отменяет его.
 */
export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET;
  if (secret && !secretsMatch(request.headers.get("authorization") ?? "", `Bearer ${secret}`)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (process.env.NODE_ENV === "production" && !secret) {
    return NextResponse.json({ error: "CRON_SECRET is not configured" }, { status: 503 });
  }
  const now = new Date();
  const wakeups = await scheduleUpcomingRemindersForAllClinics(now);
  // Один проход на все клиники: у каждой свой номер, но общий планировщик.
  const sweep = await runReminderSweep(now);
  const processed = sweep.clinics.reduce((total, item) => total + item.sent.length, 0);
  return NextResponse.json({
    ok: true,
    // Наложившийся тик — не ошибка: предыдущий проход ещё идёт и всё отправит сам.
    skipped: !sweep.ran,
    clinics: sweep.clinics.length,
    processed,
    scheduled: wakeups.reduce((total, item) => total + item.scheduled, 0),
    results: sweep.clinics,
  });
}
