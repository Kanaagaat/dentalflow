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
  if (!user) {
    return {
      user: null,
      denied: NextResponse.json(
        { error: "Требуется вход в админку." },
        { status: 401 },
      ),
    };
  }
  if (request && user.role === "viewer" && changesData(request)) {
    return {
      user: null,
      denied: NextResponse.json(
        { error: "У вашей учётной записи доступ только на просмотр." },
        { status: 403 },
      ),
    };
  }
  return { user, denied: null };
}

/**
 * Песочница «Проверка агента» пишет только в копию клиники, поэтому пробовать
 * агента можно и с доступом на просмотр.
 */
const VIEWER_WRITABLE_PATHS = new Set(["/api/agent", "/api/agent/reset"]);

/**
 * Меняет ли запрос данные клиники.
 *
 * Роль `viewer` раньше нигде не проверялась и давала те же права, что и
 * владелец: включить автоответы, удалить врача, отправить пациенту сообщение.
 * Проверка стоит здесь, а не в каждом маршруте, — новый маршрут с POST
 * получает её автоматически.
 */
function changesData(request: Request): boolean {
  if (request.method === "GET" || request.method === "HEAD") return false;
  return !VIEWER_WRITABLE_PATHS.has(new URL(request.url).pathname);
}

export type { SessionUser };
