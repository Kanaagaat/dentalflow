import { NextResponse, type NextRequest } from "next/server";

/**
 * Ворота админки.
 *
 * Здесь проверяется только наличие сессионной куки — proxy в Next 16 может
 * исполняться на CDN отдельно от кода приложения, обращаться к базе отсюда нельзя.
 * Настоящая проверка сессии живёт в `requireUser()` внутри обработчиков и страниц;
 * подделанная кука проходит этот слой, но упирается в неё.
 *
 * Список составлен как «запрещено всё, кроме перечисленного»: при обратном подходе
 * каждый новый маршрут по умолчанию оказывался бы открытым наружу, и о защите
 * пришлось бы вспоминать вручную.
 */

const SESSION_COOKIE = "dentalflow_session";

/** Страницы, доступные без входа. */
const PUBLIC_PAGES = new Set([
  "/",
  "/login",
  "/privacy",
  "/terms",
  "/data-deletion",
]);

/**
 * Публичные endpoint'ы. Каждый защищён собственным механизмом:
 * webhook — подписью Meta (`WHATSAPP_APP_SECRET`), health и задачи
 * планировщика — `CRON_SECRET`, вход — самим паролем, потребители очереди —
 * отсутствием публичного адреса.
 *
 * Планировщик приходит без куки сессии. Адрес из `vercel.json`, не попавший
 * сюда, получает 401 от этого файла и молча не выполняется: так суточный
 * возврат диалогов агенту не работал ни разу. Тест `proxy.test.ts` сверяет
 * этот список с `vercel.json`.
 */
const PUBLIC_API_PREFIXES = [
  "/api/auth/",
  "/api/whatsapp/webhook",
  "/api/whatsapp/health",
  "/api/reminders/run",
  "/api/agent/release-handoffs",
  // Потребители Vercel Queues: публичного адреса у них нет, вызывает их только
  // инфраструктура очередей — и без куки сессии.
  "/api/queues/",
];

export function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl;

  if (PUBLIC_PAGES.has(pathname)) return NextResponse.next();
  if (PUBLIC_API_PREFIXES.some((prefix) => pathname.startsWith(prefix))) {
    return NextResponse.next();
  }

  if (request.cookies.get(SESSION_COOKIE)) return NextResponse.next();

  // API отвечает кодом, а не редиректом: fetch из админки должен увидеть 401 и
  // показать «войдите заново», а не разбирать HTML страницы входа как JSON.
  if (pathname.startsWith("/api/")) {
    return NextResponse.json(
      { error: "Требуется вход в админку." },
      { status: 401 },
    );
  }

  const login = new URL("/login", request.url);
  if (pathname !== "/") login.searchParams.set("next", pathname);
  return NextResponse.redirect(login);
}

export const config = {
  // Статика и favicon мимо проверки: иначе страница входа приедет без стилей.
  matcher: ["/((?!_next/static|_next/image|favicon.ico|.*\\.(?:png|jpg|svg|ico|webp)$).*)"],
};
