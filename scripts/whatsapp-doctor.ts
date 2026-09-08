/**
 * `npm run whatsapp:doctor` — одна команда, отвечающая на вопрос
 * «почему WhatsApp молчит».
 *
 * Проверяет переменные окружения, токен, номер, подписку WABA на webhook,
 * доступность webhook снаружи и режим агента, а затем печатает по-русски, что
 * именно сломано и что с этим сделать.
 */

import {
  runWhatsAppDiagnostics,
  type DiagnosticCheck,
  type DiagnosticsReport,
} from "@/lib/whatsapp/diagnostics";
import { color, loadEnvFiles, parseArgs } from "./cli";

const HELP = `DentalFlow · диагностика WhatsApp

  npm run whatsapp:doctor                      локальная проверка
  npm run whatsapp:doctor -- --url https://…   указать публичный адрес приложения
  npm run whatsapp:doctor -- --server https://… снять отчёт с работающего сервера
  npm run whatsapp:doctor -- --no-network      без запросов к Meta
  npm run whatsapp:doctor -- --json            машинный вывод

Локальный запуск читает режим агента из демо-хранилища. Настоящий режим знает
только работающий сервер — для него используйте --server (нужен CRON_SECRET,
если он задан в окружении сервера).`;

const SYMBOL: Record<DiagnosticCheck["status"], string> = {
  ok: "+",
  warn: "!",
  fail: "x",
  skip: "-",
};

function paintStatus(status: DiagnosticCheck["status"], text: string): string {
  if (status === "ok") return color.green(text);
  if (status === "warn") return color.yellow(text);
  if (status === "fail") return color.red(text);
  return color.dim(text);
}

async function fetchRemoteReport(base: string): Promise<DiagnosticsReport> {
  const url = new URL("/api/whatsapp/health", base);
  const secret = process.env.CRON_SECRET;

  let response: Response;
  try {
    response = await fetch(url, {
      headers: secret ? { authorization: `Bearer ${secret}` } : undefined,
      signal: AbortSignal.timeout(30_000),
    });
  } catch (cause) {
    throw new Error(
      `${url.origin} недоступен: ${cause instanceof Error ? cause.message : String(cause)}.\nПроверьте адрес и что приложение запущено.`,
    );
  }
  const raw = await response.text();
  let payload: DiagnosticsReport & { error?: string };
  try {
    payload = JSON.parse(raw) as DiagnosticsReport & { error?: string };
  } catch {
    // Вместо отчёта пришла страница: чаще всего это Vercel Deployment Protection
    // или адрес другого приложения.
    throw new Error(
      `${url.origin} ответил ${response.status}, но не отчётом диагностики. Первые строки ответа:\n${raw.slice(0, 200)}`,
    );
  }
  if (payload.error) {
    throw new Error(
      `${url.origin} ответил ${response.status}: ${payload.error}` +
        (response.status === 401
          ? "\nЛокальный CRON_SECRET не совпадает с серверным."
          : ""),
    );
  }
  return payload;
}

function render(report: DiagnosticsReport, source: string): void {
  console.log("");
  console.log(color.bold("DentalFlow · диагностика WhatsApp"));
  console.log(color.dim(`Источник: ${source}`));
  console.log("");

  let currentGroup = "";
  for (const check of report.checks) {
    if (check.group !== currentGroup) {
      currentGroup = check.group;
      console.log(color.bold(currentGroup));
    }
    const mark = paintStatus(check.status, SYMBOL[check.status]);
    console.log(`  ${mark} ${check.title}`);
    console.log(`     ${color.dim(check.detail)}`);
    if (check.fix) console.log(`     ${color.cyan(`→ ${check.fix}`)}`);
  }

  console.log("");
  console.log(report.ok ? color.green(report.summary) : color.red(report.summary));

  if (report.nextSteps.length > 0) {
    console.log("");
    console.log(color.bold("Что сделать по порядку"));
    report.nextSteps.forEach((step, index) => {
      console.log(`  ${index + 1}. ${step}`);
    });
  }

  if (report.notes.length > 0) {
    console.log("");
    console.log(color.bold("Помнить"));
    for (const note of report.notes) console.log(`  ${color.dim(`• ${note}`)}`);
  }
  console.log("");
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  if (args.has("help") || args.has("h")) {
    console.log(HELP);
    return;
  }

  const loaded = loadEnvFiles();
  const server = args.get("server");
  const asJson = args.has("json");

  const report = server
    ? await fetchRemoteReport(server)
    : await runWhatsAppDiagnostics({
        baseUrl: args.get("url"),
        skipNetwork: args.has("no-network"),
      });

  if (asJson) {
    console.log(JSON.stringify(report, null, 2));
  } else {
    const source = server
      ? `${server} (живой сервер)`
      : `локальный запуск${loaded.length > 0 ? `, окружение из ${loaded.join(" и ")}` : ", файлов .env нет"}`;
    render(report, source);
    if (!server) {
      console.log(
        color.dim(
          "Режим агента прочитан из демо-хранилища этого процесса. Настоящий режим покажет --server https://ваш-домен.\n",
        ),
      );
    }
  }

  process.exitCode = report.ok ? 0 : 1;
}

main().catch((error: unknown) => {
  console.error(color.red(error instanceof Error ? error.message : String(error)));
  process.exitCode = 1;
});
