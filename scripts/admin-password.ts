/**
 * `npm run admin:password` — смена пароля администратора.
 *
 * Все активные сессии этой учётной записи после смены закрываются: пароль меняют
 * в том числе потому, что старый мог утечь, и оставлять по нему открытый вход
 * означало бы, что смена ничего не дала.
 */

import { hasDatabase, pool } from "@/lib/db/client";
import { authStore } from "@/lib/auth/store";
import { hashPassword, passwordProblem } from "@/lib/auth/password";
import { color, createPrompter, loadEnvFiles } from "./cli";

async function main() {
  loadEnvFiles();

  if (!hasDatabase()) {
    console.error(color.red("DATABASE_URL не задан."));
    process.exitCode = 1;
    return;
  }

  const prompter = createPrompter();
  try {
    const email = (await prompter.ask("Логин администратора")).trim();
    const user = await authStore().findUserByEmail(email);
    if (!user) {
      console.error(color.red(`Учётная запись ${email} не найдена.`));
      process.exitCode = 1;
      return;
    }

    const password = await prompter.ask("Новый пароль (минимум 12 символов)");
    // Тот же явный флаг, что и при создании: политика по умолчанию не меняется.
    const problem =
      process.env.ALLOW_WEAK_PASSWORD === "true" ? null : passwordProblem(password);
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

    await authStore().setPassword(user.id, await hashPassword(password));
    await authStore().deleteSessionsForUser(user.id);

    console.log("\n" + color.green(`+ Пароль для ${user.email} изменён.`));
    console.log("Все прежние сессии этой учётной записи закрыты — войдите заново.");
  } finally {
    prompter.close();
    await pool().end().catch(() => {});
  }
}

main().catch(async (error) => {
  console.error(color.red("Не удалось сменить пароль."));
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
  await pool().end().catch(() => {});
});
