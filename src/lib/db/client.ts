import { Pool, type PoolClient, type QueryResultRow } from "pg";

/**
 * Пул соединений к Postgres.
 *
 * Создаётся лениво и только при первом запросе. Next.js исполняет модули на этапе
 * сборки, поэтому пул на верхнем уровне файла уронил бы `next build` в окружении,
 * где `DATABASE_URL` ещё не задан.
 *
 * Драйвер — обычный `pg`, а не специфичный для провайдера клиент: и Neon, и Railway,
 * и локальный Postgres подключаются одной строкой `DATABASE_URL`, поэтому смена
 * провайдера не требует правок в коде.
 */

declare global {
  var dentalFlowPool: Pool | undefined;
}

export function databaseUrl(): string | null {
  const raw = process.env.DATABASE_URL?.trim();
  return raw ? raw : null;
}

/** Есть ли настоящая база. Без неё приложение работает на in-memory репозитории. */
export function hasDatabase(): boolean {
  return databaseUrl() !== null;
}

type SslOption = boolean | { rejectUnauthorized: boolean; ca?: string };

function sslOption(url: string): SslOption {
  // Локальная база и внутренняя сеть Railway ходят без TLS.
  if (/@(localhost|127\.0\.0\.1|\[::1\]|[^/@]*\.railway\.internal)[:/]/.test(url)) {
    return false;
  }

  // Свой корневой сертификат. Нужен провайдерам, которые подписывают сертификат
  // базы сами (Railway) — с ним соединение и шифруется, и проверяется.
  const ca = process.env.DATABASE_CA_CERT?.trim();
  if (ca) return { rejectUnauthorized: true, ca };

  // Шифрование без проверки, кто на том конце. Защищает от пассивного
  // прослушивания, но не от подмены сервера, поэтому включается только явно.
  if (process.env.DATABASE_SSL_INSECURE === "true") {
    return { rejectUnauthorized: false };
  }

  return { rejectUnauthorized: true };
}

export function pool(): Pool {
  if (globalThis.dentalFlowPool) return globalThis.dentalFlowPool;

  const url = databaseUrl();
  if (!url) {
    throw new Error(
      "DATABASE_URL не задан. Задайте строку подключения Postgres или уберите " +
        "обращение к базе — приложение умеет работать на in-memory репозитории.",
    );
  }

  const created = new Pool({
    connectionString: url,
    ssl: sslOption(url),
    // Serverless-инстансы Vercel переиспользуются, но их много. Маленький пул на
    // инстанс не даёт им вместе упереться в лимит соединений провайдера.
    max: Number(process.env.DATABASE_POOL_MAX ?? 3),
    idleTimeoutMillis: 10_000,
    connectionTimeoutMillis: 10_000,
  });

  // Иначе разрыв соединения на стороне провайдера роняет весь процесс.
  created.on("error", (error) => {
    console.error("[db] неожиданная ошибка простаивающего соединения:", error.message);
  });

  globalThis.dentalFlowPool = created;
  return created;
}

export async function query<T extends QueryResultRow>(
  text: string,
  params: readonly unknown[] = [],
): Promise<T[]> {
  // Массив параметров — даже пустой — переводит pg на расширенный протокол, а он
  // запрещает несколько команд в одном запросе. Без этой ветки файл схемы
  // целиком выполнить нельзя: `npm run db:migrate` падал бы на первой же
  // точке с запятой.
  const result = params.length
    ? await pool().query<T>(text, params as unknown[])
    : await pool().query<T>(text);
  return result.rows;
}

export async function queryOne<T extends QueryResultRow>(
  text: string,
  params: readonly unknown[] = [],
): Promise<T | null> {
  const rows = await query<T>(text, params);
  return rows[0] ?? null;
}

/**
 * Транзакция. Нужна там, где несколько записей должны быть видны только вместе:
 * добавление сообщения одновременно двигает `last_message_at` диалога, и читатель
 * не должен увидеть одно без другого.
 */
export async function transaction<T>(
  fn: (client: PoolClient) => Promise<T>,
): Promise<T> {
  const client = await pool().connect();
  try {
    await client.query("begin");
    const result = await fn(client);
    await client.query("commit");
    return result;
  } catch (error) {
    await client.query("rollback").catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}
