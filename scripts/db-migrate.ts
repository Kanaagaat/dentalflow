/**
 * `npm run db:migrate` — применяет `database/schema.sql` и создаёт клинику.
 *
 * Скрипт идемпотентный: схема написана через `create ... if not exists`, а
 * клиника, график и настройки вставляются с `on conflict do nothing`. Повторный
 * запуск на рабочей базе ничего не перезаписывает и не стирает.
 */

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { PRIMARY_CLINIC_ID } from "@/lib/data/clinic";
import { bootstrapClinic } from "@/lib/data/postgres-repository";
import { databaseUrl, pool, query } from "@/lib/db/client";
import { authStore } from "@/lib/auth/store";
import { color, loadEnvFiles } from "./cli";

/** Показывает, куда подключились, не раскрывая пароль в логах CI. */
function describeTarget(url: string): string {
  try {
    const parsed = new URL(url);
    return `${parsed.host}${parsed.pathname}`;
  } catch {
    return "указанная база";
  }
}

async function main() {
  const loaded = loadEnvFiles();
  const url = databaseUrl();

  if (!url) {
    console.error(color.red("DATABASE_URL не задан."));
    console.error(
      loaded.length > 0
        ? `Прочитаны ${loaded.join(" и ")}, но переменной там нет.`
        : "Файлов .env не найдено.",
    );
    console.error(
      "\nЗадайте строку подключения Postgres — например, из Neon или Railway:\n" +
        "  DATABASE_URL=postgresql://user:пароль@host/база\n",
    );
    process.exitCode = 1;
    return;
  }

  console.log(color.bold(`База: ${describeTarget(url)}`));

  const schema = readFileSync(resolve(process.cwd(), "database/schema.sql"), "utf8");
  console.log("Применяю схему…");
  // Схема выполняется одним запросом: pg разбирает несколько операторов, а
  // отдельные транзакции на каждый оператор оставили бы базу применённой наполовину.
  await query(schema);
  console.log(color.green("+ Таблицы и индексы на месте"));

  // Права суперадмина — явный шаг оператора, а не строка в схеме: логин в
  // схеме получал бы доступ ко всем клиникам в любой базе, где его заведут.
  const platformOwner = process.env.PLATFORM_OWNER_LOGIN?.trim();
  if (platformOwner) {
    const granted = await query<{ user_id: string }>(
      `insert into platform_members (user_id, role)
       select id, 'platform_owner' from admin_users where lower(email) = lower($1)
       on conflict (user_id) do update set role = excluded.role
       returning user_id`,
      [platformOwner],
    );
    console.log(
      granted.length
        ? color.green(`+ ${platformOwner}: доступ к внутренней панели выдан`)
        : color.yellow(`Логин ${platformOwner} не найден — доступ к внутренней панели не выдан.`),
    );
  }

  console.log("Проверяю клинику…");
  await bootstrapClinic(PRIMARY_CLINIC_ID);
  console.log(color.green(`+ Клиника ${PRIMARY_CLINIC_ID}, график и настройки готовы`));

  const users = await authStore().countUsers();
  if (users === 0) {
    console.log(
      "\n" +
        color.yellow("Учётных записей нет — войти в админку пока нельзя.") +
        "\nСоздайте первую: " +
        color.cyan("npm run admin:create"),
    );
  } else {
    console.log(color.dim(`Учётных записей: ${users}`));
  }

  await pool().end();
}

main().catch(async (error) => {
  console.error(color.red("Миграция не выполнена."));
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
  await pool().end().catch(() => {});
});
