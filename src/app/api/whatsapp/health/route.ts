import { NextResponse } from "next/server";
import { runWhatsAppDiagnostics } from "@/lib/whatsapp/diagnostics";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Живая диагностика подключения WhatsApp: тот же отчёт, что печатает
 * `npm run whatsapp:doctor`, но снятый с работающего сервера — поэтому режим
 * агента здесь настоящий, а не значение из seed.
 *
 * Отчёт раскрывает конфигурацию (номер, WABA, длину токена), поэтому в
 * production закрыт тем же CRON_SECRET, что и планировщик напоминаний.
 */
export async function GET(request: Request) {
  const url = new URL(request.url);
  const secret = process.env.CRON_SECRET;
  const provided =
    request.headers.get("authorization")?.replace(/^Bearer\s+/i, "") ??
    url.searchParams.get("secret") ??
    "";

  if (secret) {
    if (provided !== secret) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
  } else if (process.env.NODE_ENV === "production") {
    return NextResponse.json(
      {
        error:
          "CRON_SECRET не задан: диагностика раскрывает конфигурацию, поэтому в production закрыта.",
      },
      { status: 503 },
    );
  }

  const report = await runWhatsAppDiagnostics({
    baseUrl: url.searchParams.get("url") ?? url.origin,
    skipNetwork: url.searchParams.get("network") === "off",
  });

  return NextResponse.json(report, { status: report.ok ? 200 : 503 });
}
