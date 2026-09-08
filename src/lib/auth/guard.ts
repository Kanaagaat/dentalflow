import { NextResponse } from "next/server";
import { currentUser, type SessionUser } from "@/lib/auth/session";

/**
 * Настоящая проверка доступа к админке.
 *
 * `src/proxy.ts` смотрит только на наличие куки — он может исполняться отдельно
 * от приложения и не имеет доступа к базе. Подделанная кука проходит его и
 * упирается сюда, поэтому каждый маршрут с данными пациентов обязан вызвать
 * `requireSession()` до того, как что-то прочитает или запишет.
 */
export async function requireSession(request?: Request): Promise<
  { user: SessionUser; denied: null } | { user: null; denied: NextResponse }
> {
  const user = await currentUser(request);
  if (user) return { user, denied: null };
  return {
    user: null,
    denied: NextResponse.json(
      { error: "Требуется вход в админку." },
      { status: 401 },
    ),
  };
}

export type { SessionUser };
