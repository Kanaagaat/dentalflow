/**
 * Общее для консольных утилит: чтение .env, цвета и вопросы пользователю.
 * Отдельный файл, чтобы doctor и register вели себя одинаково.
 */

import { existsSync, readFileSync } from "node:fs";
import { createInterface } from "node:readline/promises";
import { resolve } from "node:path";
import { Writable } from "node:stream";

/**
 * Порядок как в Next.js: настоящее окружение важнее файлов, `.env.local`
 * важнее `.env`. Свой парсер вместо `--env-file`, чтобы приоритет был явным.
 */
export function loadEnvFiles(cwd = process.cwd()): string[] {
  const loaded: string[] = [];
  for (const file of [".env.local", ".env"]) {
    const path = resolve(cwd, file);
    if (!existsSync(path)) continue;
    loaded.push(file);
    for (const line of readFileSync(path, "utf8").split("\n")) {
      const match = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/.exec(line);
      if (!match) continue;
      const [, key, rawValue] = match;
      if (process.env[key] !== undefined) continue;
      let value = rawValue.trim();
      if (
        (value.startsWith('"') && value.endsWith('"') && value.length > 1) ||
        (value.startsWith("'") && value.endsWith("'") && value.length > 1)
      ) {
        value = value.slice(1, -1);
      } else {
        value = value.split(" #")[0].trim();
      }
      process.env[key] = value;
    }
  }
  return loaded;
}

const useColor = Boolean(process.stdout.isTTY) && !process.env.NO_COLOR;

function paint(code: string) {
  return (text: string) => (useColor ? `\u001b[${code}m${text}\u001b[0m` : text);
}

export const color = {
  bold: paint("1"),
  dim: paint("2"),
  green: paint("32"),
  yellow: paint("33"),
  red: paint("31"),
  cyan: paint("36"),
};

/** Аргументы вида `--url https://…` и `--url=https://…`. */
export function parseArgs(argv: string[]): Map<string, string> {
  const result = new Map<string, string>();
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (!arg.startsWith("--")) continue;
    const [name, inlineValue] = arg.slice(2).split("=", 2);
    if (inlineValue !== undefined) {
      result.set(name, inlineValue);
      continue;
    }
    const next = argv[index + 1];
    if (next && !next.startsWith("--")) {
      result.set(name, next);
      index += 1;
    } else {
      result.set(name, "true");
    }
  }
  return result;
}

export interface Prompter {
  ask(question: string, fallback?: string): Promise<string>;
  /** Ввод без эха: токен и PIN не должны оставаться на экране и в скроллбеке. */
  askSecret(question: string): Promise<string>;
  confirm(question: string, fallback?: boolean): Promise<boolean>;
  close(): void;
}

/** Поток вывода readline, который можно временно заглушить на время ввода. */
class MutableOutput extends Writable {
  muted = false;

  override _write(
    chunk: Buffer | string,
    encoding: BufferEncoding,
    callback: (error?: Error | null) => void,
  ): void {
    if (!this.muted) process.stdout.write(chunk, encoding);
    callback();
  }
}

export function createPrompter(): Prompter {
  const output = new MutableOutput();
  const rl = createInterface({
    input: process.stdin,
    output,
    terminal: process.stdin.isTTY === true,
  });

  /**
   * Ввод кончился — конвейер, закрытый терминал, Ctrl-D. Дальше спрашивать
   * нечего: пустой ответ уводит вызывающий код в его же значение по умолчанию,
   * а «readline was closed» посреди подключения номера ничего не объясняет.
   */
  async function question(prompt: string): Promise<string> {
    try {
      return await rl.question(prompt);
    } catch {
      return "";
    }
  }

  return {
    async ask(question_, fallback) {
      const suffix = fallback ? color.dim(` [${fallback}]`) : "";
      const answer = (await question(`${question_}${suffix}: `)).trim();
      return answer || fallback || "";
    },
    async askSecret(question_) {
      // Приглашение readline печатает синхронно, поэтому глушить вывод можно
      // сразу после вызова: приглашение уже на экране, а ввод — ещё нет.
      const pending = question(`${question_}: `);
      output.muted = true;
      try {
        return (await pending).trim();
      } finally {
        output.muted = false;
        process.stdout.write("\n");
      }
    },
    async confirm(question_, fallback = true) {
      const hint = fallback ? "Д/н" : "д/Н";
      const answer = (await question(`${question_} ${color.dim(`(${hint})`)}: `))
        .trim()
        .toLowerCase();
      if (!answer) return fallback;
      return ["д", "да", "y", "yes"].includes(answer);
    },
    close() {
      rl.close();
    },
  };
}
