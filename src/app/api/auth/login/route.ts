import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { authStore } from "@/lib/auth/store";
import { hashPassword, verifyPassword } from "@/lib/auth/password";
import { startSession } from "@/lib/auth/session";
import { clearFailures, isThrottled, registerFailure } from "@/lib/auth/throttle";

const loginSchema = z.object({
  email: z.string().min(1).max(320),
  password: z.string().min(1).max(200),
});

function clientKey(request: NextRequest): string {
  return (
    request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
    request.headers.get("x-real-ip") ||
    "unknown"
  );
}

/**
 * Хеш-пустышка для несуществующего логина.
 *
 * Без неё ответ «такого логина нет» приходил мгновенно, а «неверный пароль» —
 * после scrypt: по времени ответа можно было перебирать, какие логины заведены,
 * несмотря на одинаковый текст ошибки.
 */
let dummyHash: Promise<string> | null = null;
function timingDummy(): Promise<string> {
  dummyHash ??= hashPassword("dentalflow-timing-dummy-password");
  return dummyHash;
}

export async function POST(request: NextRequest) {
  const key = clientKey(request);
  if (await isThrottled(key)) {
    return NextResponse.json(
      { error: "Слишком много попыток входа. Повторите через 15 минут." },
      { status: 429 },
    );
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Некорректный запрос." }, { status: 400 });
  }

  const parsed = loginSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Введите логин и пароль." },
      { status: 400 },
    );
  }

  const user = await authStore().findUserByEmail(parsed.data.email);

  // Один и тот же текст на «нет такого логина» и «неверный пароль»: разные
  // ответы позволяют по очереди выяснить, какие учётные записи вообще заведены.
  const ok = await verifyPassword(
    parsed.data.password,
    user?.passwordHash ?? (await timingDummy()),
  );
  if (!user || !ok) {
    await registerFailure(key);
    return NextResponse.json(
      { error: "Неверный логин или пароль." },
      { status: 401 },
    );
  }

  await clearFailures(key);
  await startSession(user);
  return NextResponse.json({ email: user.email, role: user.role });
}
