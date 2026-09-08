/**
 * Чтение и запись ключей в `.env.local`.
 *
 * Токен и id номера раньше приходилось переносить руками из вывода команды в
 * файл — на этом шаге и терялись символы. Здесь запись идёт на месте: порядок
 * строк и комментарии сохраняются, известный ключ заменяется, новый дописывается
 * в конец.
 */

import { chmodSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

const KEY_LINE = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=/;

export function envFilePath(cwd = process.cwd()): string {
  return resolve(cwd, ".env.local");
}

/**
 * Значение в кавычках нужно только когда без них файл прочитается иначе:
 * пробел обрежется, а ` #` начнёт комментарий.
 */
function quote(value: string): string {
  return /[\s#"']/.test(value) ? `"${value.replace(/(["\\])/g, "\\$1")}"` : value;
}

/**
 * Возвращает список ключей, которые изменились. Пустой список означает, что в
 * файле уже лежали ровно эти значения и запись не потребовалась.
 */
export function upsertEnvValues(
  values: Record<string, string>,
  path = envFilePath(),
): string[] {
  const original = existsSync(path) ? readFileSync(path, "utf8") : "";
  const lines = original.split("\n");
  const pending = new Map(Object.entries(values));
  const changed: string[] = [];

  for (let index = 0; index < lines.length; index += 1) {
    const match = KEY_LINE.exec(lines[index]);
    if (!match) continue;
    const key = match[1];
    const next = pending.get(key);
    if (next === undefined) continue;

    const replacement = `${key}=${quote(next)}`;
    if (lines[index] !== replacement) {
      lines[index] = replacement;
      changed.push(key);
    }
    pending.delete(key);
  }

  if (pending.size > 0) {
    // Отделяем дописанное от последней секции файла, но не плодим пустые строки
    // при повторных запусках.
    if (lines.length > 0 && lines[lines.length - 1].trim() !== "") lines.push("");
    for (const [key, value] of pending) {
      lines.push(`${key}=${quote(value)}`);
      changed.push(key);
    }
    lines.push("");
  }

  if (changed.length === 0) return [];

  const text = lines.join("\n").replace(/\n{3,}$/, "\n");
  writeFileSync(path, text, { encoding: "utf8", mode: 0o600 });
  // Файл мог существовать с более широкими правами: в нём лежит токен Meta.
  try {
    chmodSync(path, 0o600);
  } catch {
    // Права не наши — не повод останавливать запись.
  }
  return changed;
}
