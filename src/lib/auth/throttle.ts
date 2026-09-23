/**
 * Ограничитель попыток входа.
 *
 * Счётчик живёт в базе (`login_attempts`), а не в памяти инстанса: на Vercel
 * запросы одного перебора разлетаются по разным инстансам, и счётчик в памяти
 * каждого из них видел лишь часть попыток — то есть почти не мешал подбору.
 * Без базы (локальная разработка, тесты) и в промежутке между выкладкой кода и
 * миграцией работает прежний счётчик в памяти.
 */

import { hasDatabase, query, queryOne } from "@/lib/db/client";

const WINDOW_MS = 15 * 60_000;
const MAX_ATTEMPTS = 10;

/** Код Postgres для «таблицы не существует». */
const UNDEFINED_TABLE = "42P01";

interface Attempts {
  count: number;
  firstAt: number;
}

declare global {
  var dentalFlowLoginAttempts: Map<string, Attempts> | undefined;
}

function memory(): Map<string, Attempts> {
  globalThis.dentalFlowLoginAttempts ??= new Map();
  return globalThis.dentalFlowLoginAttempts;
}

type TableResult<T> = { ok: true; value: T } | { ok: false };

/** Запрос к таблице счётчиков. `ok: false` — базы или таблицы нет, работает память. */
async function fromTable<T>(run: () => Promise<T>): Promise<TableResult<T>> {
  if (!hasDatabase()) return { ok: false };
  try {
    return { ok: true, value: await run() };
  } catch (error) {
    if ((error as { code?: string }).code === UNDEFINED_TABLE) return { ok: false };
    throw error;
  }
}

const WINDOW = `${WINDOW_MS} milliseconds`;

export async function isThrottled(key: string): Promise<boolean> {
  const stored = await fromTable(() =>
    queryOne<{ failures: number }>(
      `select failures from login_attempts
        where key = $1 and first_at > now() - $2::interval`,
      [key, WINDOW],
    ),
  );
  if (stored.ok) return (stored.value?.failures ?? 0) >= MAX_ATTEMPTS;

  const entry = memory().get(key);
  if (!entry) return false;
  if (Date.now() - entry.firstAt > WINDOW_MS) {
    memory().delete(key);
    return false;
  }
  return entry.count >= MAX_ATTEMPTS;
}

export async function registerFailure(key: string): Promise<void> {
  // Окно начинается заново, если прошлая серия попыток уже устарела. Старые
  // строки заодно удаляются — отдельный планировщик ради этого не нужен.
  const recorded = await fromTable(async () => {
    await query(`delete from login_attempts where first_at < now() - interval '1 day'`);
    return query(
      `insert into login_attempts (key, failures, first_at) values ($1, 1, now())
       on conflict (key) do update set
         failures = case
           when login_attempts.first_at <= now() - $2::interval then 1
           else login_attempts.failures + 1
         end,
         first_at = case
           when login_attempts.first_at <= now() - $2::interval then now()
           else login_attempts.first_at
         end`,
      [key, WINDOW],
    );
  });
  if (recorded.ok) return;

  const entry = memory().get(key);
  if (!entry || Date.now() - entry.firstAt > WINDOW_MS) {
    memory().set(key, { count: 1, firstAt: Date.now() });
    return;
  }
  entry.count += 1;
}

export async function clearFailures(key: string): Promise<void> {
  await fromTable(() => query(`delete from login_attempts where key = $1`, [key]));
  memory().delete(key);
}
