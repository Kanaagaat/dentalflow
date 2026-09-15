import { NextResponse } from "next/server";
import { prepareAgentSandbox } from "@/lib/agent/sandbox";
import { requireSession } from "@/lib/auth/guard";

export const runtime = "nodejs";

/**
 * Подготовка песочницы для проверки агента.
 *
 * `GET` — открытие страницы: обновляет копию услуг, цен и расписания, но не
 * трогает текущий разговор. Вторая вкладка не должна обрывать диалог в первой.
 *
 * `POST` — кнопка «Начать заново»: дополнительно стирает переписку и записи,
 * созданные во время предыдущей проверки.
 */
export async function GET(request: Request) {
  const { user, denied } = await requireSession(request);
  if (denied) return denied;

  return NextResponse.json(await prepareAgentSandbox(false, user.clinicId));
}

export async function POST(request: Request) {
  const { user, denied } = await requireSession(request);
  if (denied) return denied;

  return NextResponse.json(await prepareAgentSandbox(true, user.clinicId));
}
