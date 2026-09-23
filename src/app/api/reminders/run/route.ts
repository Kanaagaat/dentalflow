import { NextResponse } from "next/server";
import { secretsMatch } from "@/lib/auth/session";
import { runReminderSweep } from "@/lib/reminders/service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Тик планировщика.
 *
 * Расписание живёт снаружи: `.github/workflows/reminders.yml` зовёт этот адрес
 * раз в 20 минут, `vercel.json` — раз в сутки резервом (чаще на Hobby нельзя).
 * Обработчик сам решает, кому пора слать: отправляется всё, до чего осталось не
 * больше выбранных в настройках часов, поэтому пропущенный тик задерживает
 * напоминание, но не отменяет его.
 */
export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET;
  if (secret && !secretsMatch(request.headers.get("authorization") ?? "", `Bearer ${secret}`)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (process.env.NODE_ENV === "production" && !secret) {
    return NextResponse.json({ error: "CRON_SECRET is not configured" }, { status: 503 });
  }
  // Один проход на все клиники: у каждой свой номер, но общий планировщик.
  const sweep = await runReminderSweep();
  const processed = sweep.clinics.reduce((total, item) => total + item.sent.length, 0);
  return NextResponse.json({
    ok: true,
    // Наложившийся тик — не ошибка: предыдущий проход ещё идёт и всё отправит сам.
    skipped: !sweep.ran,
    clinics: sweep.clinics.length,
    processed,
    results: sweep.clinics,
  });
}
