/**
 * Отправка переменной в окружение деплоя.
 *
 * Токен и id номера нужны в двух местах: локально и на Vercel. Пока второй шаг
 * делался руками через веб-интерфейс, деплой месяцами жил со старым значением —
 * доктор при этом показывал зелёный локальный результат.
 */

import { spawn } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";

export type VercelTarget = "production" | "preview" | "development";

export function linkedVercelProject(cwd = process.cwd()): string | null {
  const path = resolve(cwd, ".vercel", "project.json");
  if (!existsSync(path)) return null;
  try {
    const parsed = JSON.parse(readFileSync(path, "utf8")) as { projectName?: string };
    return parsed.projectName ?? null;
  } catch {
    return null;
  }
}

interface RunResult {
  code: number;
  output: string;
}

function run(args: string[], input?: string): Promise<RunResult> {
  return new Promise((resolveRun) => {
    const child = spawn("npx", ["--yes", "vercel", ...args], {
      stdio: ["pipe", "pipe", "pipe"],
    });
    let output = "";
    child.stdout.on("data", (chunk: Buffer) => {
      output += chunk.toString();
    });
    child.stderr.on("data", (chunk: Buffer) => {
      output += chunk.toString();
    });
    child.on("error", (error) => resolveRun({ code: 1, output: error.message }));
    child.on("close", (code) => resolveRun({ code: code ?? 1, output }));
    if (input !== undefined) child.stdin.write(input);
    child.stdin.end();
  });
}

/**
 * Значение передаётся через stdin, а не аргументом: список процессов виден
 * другим программам на машине, а токен Meta даёт полный доступ к переписке.
 */
export async function pushVercelEnv(
  key: string,
  value: string,
  target: VercelTarget = "production",
): Promise<{ ok: true } | { ok: false; message: string }> {
  // Существующую переменную `vercel env add` не перезаписывает, поэтому сначала
  // снимаем старую. Её отсутствие — не ошибка.
  await run(["env", "rm", key, target, "--yes"]);

  const added = await run(["env", "add", key, target], value);
  if (added.code !== 0) {
    return { ok: false, message: added.output.trim() || `vercel env add ${key} вернул ошибку.` };
  }
  return { ok: true };
}
