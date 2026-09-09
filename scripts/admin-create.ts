/**
 * `npm run admin:create` — заводит учётную запись для входа в админку.
 *
 * Пароль спрашивается интерактивно и никогда не берётся из аргументов командной
 * строки: аргументы видны в списке процессов и остаются в истории оболочки.
 *
 * Клиника задаётся переменной `CLINIC_ID`; без неё берётся основная. Так команда
 * заводит администратора и первой клинике, и второй, не спрашивая лишнего у тех,
 * у кого клиника одна.
 */

import { PRIMARY_CLINIC_ID } from "@/lib/data/clinic";
import { bootstrapClinic } from "@/lib/data/postgres-repository";
import { databaseUrl, hasDatabase, pool } from "@/lib/db/client";
import { authStore } from "@/lib/auth/store";
import { hashPassword, passwordProblem } from "@/lib/auth/password";
import { color, createPrompter, loadEnvFiles } from "./cli";

async function main() {
  loadEnvFiles();

  /**
   * Явное разрешение на пароль, не отвечающий требованиям.
   *
   * Правило «12 символов, буквы и цифра» остаётся по умолчанию для всех. Флаг
   * нужен, чтобы отступление от него было видно прямо в команде, а не
   * превратилось в тихое ослабление политики для всего продукта.
   */
  const allowWeak = process.env.ALLOW_WEAK_PASSWORD === "true";

  if (!hasDatabase()) {
    console.error(color.red("DATABASE_URL не задан."));
    console.error(
      "Учётные записи хранятся в базе. Сначала подключите Postgres и выполните " +
        color.cyan("npm run db:migrate") +
        ".",
    );
    process.exitCode = 1;
    return;
  }

  const clinicId = process.env.CLINIC_ID?.trim() || PRIMARY_CLINIC_ID;
  await bootstrapClinic(clinicId);
  if (clinicId !== PRIMARY_CLINIC_ID) {
    console.log(color.dim(`Клиника: ${clinicId}`));
  }

  // Неинтерактивный режим для CI и автоматизации: пароль читается из окружения,
  // а не из аргумента командной строки — аргументы видны в списке процессов.
  if (!process.stdin.isTTY) {
    const email = process.env.ADMIN_EMAIL?.trim();
    const password = process.env.ADMIN_PASSWORD;
    if (!email || !password) {
      console.error(
        color.red("Нет терминала для ввода.") +
          "\nЗадайте ADMIN_EMAIL и ADMIN_PASSWORD в окружении команды.",
      );
      process.exitCode = 1;
      return;
    }
    const problem = allowWeak ? null : passwordProblem(password);
    if (problem) {
      console.error(color.red(problem));
      console.error(
        color.dim("Пароль нужен именно такой? Передайте ALLOW_WEAK_PASSWORD=true."),
      );
      process.exitCode = 1;
      return;
    }
    if (allowWeak && passwordProblem(password)) {
      console.warn(
        color.yellow("! Пароль слабее требований — создан по явному разрешению."),
      );
    }
    if (await authStore().findUserByEmail(email)) {
      console.error(color.red(`Учётная запись ${email} уже существует.`));
      process.exitCode = 1;
      return;
    }
    const created = await authStore().createUser({
      clinicId,
      email,
      passwordHash: await hashPassword(password),
      role: "owner",
    });
    console.log(color.green(`+ Учётная запись ${created.email} создана (роль: ${created.role}).`));
    await pool().end().catch(() => {});
    return;
  }

  const prompter = createPrompter();
  try {
    // Логин не обязан быть почтой: короткое имя вроде `admin` тоже подходит.
    const email = (await prompter.ask("Логин администратора")).trim();
    if (email.length < 3) {
      console.error(color.red("Логин должен быть не короче 3 символов."));
      process.exitCode = 1;
      return;
    }

    if (await authStore().findUserByEmail(email)) {
      console.error(color.red(`Учётная запись ${email} уже существует.`));
      process.exitCode = 1;
      return;
    }

    const password = await prompter.ask("Пароль (минимум 12 символов)");
    const problem = allowWeak ? null : passwordProblem(password);
    if (problem) {
      console.error(color.red(problem));
      process.exitCode = 1;
      return;
    }

    const repeat = await prompter.ask("Повторите пароль");
    if (repeat !== password) {
      console.error(color.red("Пароли не совпадают."));
      process.exitCode = 1;
      return;
    }

    const user = await authStore().createUser({
      clinicId,
      email,
      passwordHash: await hashPassword(password),
      role: "owner",
    });

    console.log(
      "\n" + color.green(`+ Учётная запись ${user.email} создана (роль: ${user.role}).`),
    );
    console.log("Войдите на странице " + color.cyan("/login") + ".");
  } finally {
    prompter.close();
    await pool().end().catch(() => {});
  }
}

main().catch(async (error) => {
  console.error(color.red("Не удалось создать учётную запись."));
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
  await pool().end().catch(() => {});
});
