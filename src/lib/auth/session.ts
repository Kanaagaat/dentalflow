import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { cookies } from "next/headers";
import { authStore, type AdminUser } from "@/lib/auth/store";

export const SESSION_COOKIE = "dentalflow_session";

const SESSION_DAYS = 7;
const SESSION_MS = SESSION_DAYS * 24 * 60 * 60 * 1000;

/**
 * В базе лежит не сам токен, а его SHA-256. Дамп таблицы сессий тогда не даёт
 * войти ни в один аккаунт — в отличие от токенов, сохранённых как есть.
 * Хеш здесь быстрый намеренно: у токена 256 бит энтропии, перебирать нечего.
 */
function tokenHash(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

export interface SessionUser {
  id: string;
  clinicId: string;
  email: string;
  role: AdminUser["role"];
}

/**
 * Заводит сессию в хранилище и возвращает сырой токен.
 *
 * Отделено от установки куки: так сессию можно создать там, где контекста
 * запроса нет — в тестах маршрутов и в консольных утилитах.
 */
export async function createSessionToken(
  user: AdminUser,
): Promise<{ token: string; expiresAt: Date }> {
  const token = randomBytes(32).toString("base64url");
  const expiresAt = new Date(Date.now() + SESSION_MS);
  await authStore().createSession(tokenHash(token), user.id, expiresAt);
  return { token, expiresAt };
}

export async function startSession(user: AdminUser): Promise<void> {
  const { token, expiresAt } = await createSessionToken(user);

  const jar = await cookies();
  jar.set(SESSION_COOKIE, token, {
    httpOnly: true,
    // JavaScript страницы не должен иметь доступа к токену: одна XSS иначе
    // выносит сессию вместе с доступом ко всем перепискам пациентов.
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    expires: expiresAt,
  });
}

/**
 * Токен сессии из запроса, если он передан, иначе из хранилища запроса Next.
 *
 * Обработчик маршрута всегда получает `Request` — читать куку прямо из него
 * надёжнее и, в отличие от `cookies()`, работает вне контекста запроса, поэтому
 * маршруты можно вызывать в тестах как обычные функции. `cookies()` остаётся для
 * серверных страниц, куда запрос не передают.
 */
async function sessionToken(request?: Request): Promise<string | null> {
  if (request) {
    const header = request.headers.get("cookie");
    if (!header) return null;
    for (const part of header.split(";")) {
      const index = part.indexOf("=");
      if (index === -1) continue;
      if (part.slice(0, index).trim() !== SESSION_COOKIE) continue;
      // Испорченная кука («%E0%A4%A») — это «не вошёл», а не ошибка сервера.
      try {
        return decodeURIComponent(part.slice(index + 1).trim());
      } catch {
        return null;
      }
    }
    return null;
  }

  const jar = await cookies();
  return jar.get(SESSION_COOKIE)?.value ?? null;
}

export async function currentUser(request?: Request): Promise<SessionUser | null> {
  const token = await sessionToken(request);
  if (!token) return null;

  const session = await authStore().findSession(tokenHash(token));
  if (!session) return null;

  const user = await authStore().findUserById(session.userId);
  if (!user) return null;

  return {
    id: user.id,
    clinicId: user.clinicId,
    email: user.email,
    role: user.role,
  };
}

export async function endSession(): Promise<void> {
  const jar = await cookies();
  const token = jar.get(SESSION_COOKIE)?.value;
  if (token) await authStore().deleteSession(tokenHash(token));
  jar.delete(SESSION_COOKIE);
}

/** Значение куки для тестов и для ручной проверки маршрутов. */
export function sessionCookieHeader(token: string): string {
  return `${SESSION_COOKIE}=${encodeURIComponent(token)}`;
}

/**
 * Сравнение секретов из заголовков (например `CRON_SECRET`) за постоянное время.
 */
export function secretsMatch(left: string, right: string): boolean {
  const a = Buffer.from(left);
  const b = Buffer.from(right);
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}
