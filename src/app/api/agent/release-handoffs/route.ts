import { NextResponse } from "next/server";
import { secretsMatch } from "@/lib/auth/session";
import { dentalRepository } from "@/lib/data/repository";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Суточный предохранитель: возвращает агента всем пациентам.
 *
 * Администратор, перехвативший диалог кнопкой «Взять себе», иногда забывает
 * отдать его обратно — и агент молчит пациенту бессрочно, а не до следующего
 * ответа сотрудника. Этот тик безусловно возвращает диалог агенту для всех
 * клиник разом: `.github/workflows` не нужен, `vercel.json` зовёт этот адрес
 * раз в сутки — этого достаточно, точность до минуты тут не нужна.
 */
export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET;
  if (secret && !secretsMatch(request.headers.get("authorization") ?? "", `Bearer ${secret}`)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (process.env.NODE_ENV === "production" && !secret) {
    return NextResponse.json({ error: "CRON_SECRET is not configured" }, { status: 503 });
  }

  const released = await dentalRepository.releaseStaleHandoffs();
  return NextResponse.json({ ok: true, released: released.length, conversations: released });
}
