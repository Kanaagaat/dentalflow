import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { authStore } from "@/lib/auth/store";
import { verifyPassword } from "@/lib/auth/password";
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

export async function POST(request: NextRequest) {
  const key = clientKey(request);
  if (isThrottled(key)) {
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
  const ok = user ? await verifyPassword(parsed.data.password, user.passwordHash) : false;
  if (!user || !ok) {
    registerFailure(key);
    return NextResponse.json(
      { error: "Неверный логин или пароль." },
      { status: 401 },
    );
  }

  clearFailures(key);
  await startSession(user);
  return NextResponse.json({ email: user.email, role: user.role });
}
