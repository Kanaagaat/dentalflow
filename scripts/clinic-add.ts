/**
 * `npm run clinic:add` — подключает клинику: заводит её, привязывает номер
 * WhatsApp и создаёт владельца.
 *
 * Три шага раньше выполнялись вручную и в произвольном порядке, а пропуск
 * любого давал одну и ту же непонятную картину: пациент пишет, а в админке
 * тишина. Здесь они идут одной командой и в правильном порядке.
 *
 * Токен спрашивается интерактивно и не берётся из аргументов: аргументы видны в
 * списке процессов и остаются в истории оболочки.
 */

import { bootstrapClinic } from "@/lib/data/postgres-repository";
import { hasDatabase, pool, query } from "@/lib/db/client";
import { authStore } from "@/lib/auth/store";
import { hashPassword, passwordProblem } from "@/lib/auth/password";
import { upsertChannel } from "@/lib/whatsapp/channels";
import { hasTokenKey } from "@/lib/whatsapp/token-crypto";
import { color, createPrompter, loadEnvFiles } from "./cli";

/** `Городская стоматология` → `clinic_gorodskaya_stomatologiya`. */
function slugify(name: string): string {
  const map: Record<string, string> = {
    а: "a", б: "b", в: "v", г: "g", д: "d", е: "e", ё: "e", ж: "zh", з: "z",
    и: "i", й: "y", к: "k", л: "l", м: "m", н: "n", о: "o", п: "p", р: "r",
    с: "s", т: "t", у: "u", ф: "f", х: "h", ц: "c", ч: "ch", ш: "sh", щ: "sch",
    ъ: "", ы: "y", ь: "", э: "e", ю: "yu", я: "ya", і: "i", ә: "a", ғ: "g",
    қ: "q", ң: "n", ө: "o", ұ: "u", ү: "u", һ: "h",
  };
  const slug = [...name.toLowerCase()]
    .map((char) => map[char] ?? char)
    .join("")
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 40);
  return `clinic_${slug || Date.now().toString(36)}`;
}

async function main() {
  loadEnvFiles();

  if (!hasDatabase()) {
    console.error(color.red("DATABASE_URL не задан."));
    console.error(
      "Клиники хранятся в базе. Подключите Postgres и выполните " +
        color.cyan("npm run db:migrate") +
        ".",
    );
    process.exitCode = 1;
    return;
  }

  if (!process.stdin.isTTY) {
    console.error(color.red("Команде нужен терминал: она спрашивает пароль и токен."));
    process.exitCode = 1;
    return;
  }

  const prompter = createPrompter();
  try {
    const name = (await prompter.ask("Название клиники")).trim();
    if (name.length < 2) {
      console.error(color.red("Название слишком короткое."));
      process.exitCode = 1;
      return;
    }

    const suggested = slugify(name);
    const clinicId = (await prompter.ask("Идентификатор клиники", suggested)).trim();

    const existing = await query<{ id: string }>(`select id from clinics where id = $1`, [
      clinicId,
    ]);
    if (existing.length > 0) {
      console.error(color.red(`Клиника ${clinicId} уже существует.`));
      process.exitCode = 1;
      return;
    }

    // ─── Клиника ─────────────────────────────────────────────────────────
    await bootstrapClinic(clinicId);
    await query(`update clinics set name = $2 where id = $1`, [clinicId, name]);
    console.log(color.green(`+ Клиника ${clinicId} создана`));

    // ─── Номер WhatsApp ──────────────────────────────────────────────────
    const phoneNumberId = (await prompter.ask("Phone number ID из Meta")).trim();
    if (!phoneNumberId) {
      console.error(
        color.red("Без phone number ID входящие сообщения некому будет отдать."),
      );
      process.exitCode = 1;
      return;
    }

    const wabaId = (await prompter.ask("WhatsApp Business Account ID (можно пропустить)")).trim();
    const displayPhone = (await prompter.ask("Номер для показа, например +7 700 123 45 67")).trim();

    let accessToken = "";
    if (hasTokenKey()) {
      // Токен вводится без эха: он даёт право писать пациентам клиники и не
      // должен остаться на экране и в скроллбеке терминала.
      accessToken = await prompter.askSecret(
        "Постоянный access token клиники (Enter — общий из окружения)",
      );
    } else {
      console.warn(
        color.yellow(
          "! WHATSAPP_TOKEN_KEY не задан — токен клиники негде зашифровать.\n" +
            "  Клиника будет писать под общим WHATSAPP_ACCESS_TOKEN. Ключ создаётся так:\n" +
            "  node -e \"console.log(require('crypto').randomBytes(32).toString('base64'))\"",
        ),
      );
    }

    await upsertChannel({
      phoneNumberId,
      clinicId,
      wabaId,
      displayPhone,
      ...(accessToken ? { accessToken } : {}),
    });
    console.log(color.green(`+ Номер ${phoneNumberId} привязан к клинике`));

    // ─── Владелец ────────────────────────────────────────────────────────
    const email = (await prompter.ask("Логин владельца")).trim();
    if (email.length < 3) {
      console.error(color.red("Логин должен быть не короче 3 символов."));
      process.exitCode = 1;
      return;
    }
    if (await authStore().findUserByEmail(email)) {
      // Логин уникален на всё приложение: форма входа спрашивает только его и
      // пароль, и по одному логину пользователь должен находиться однозначно.
      console.error(
        color.red(`Логин ${email} уже занят другой клиникой. Выберите другой.`),
      );
      process.exitCode = 1;
      return;
    }

    const password = await prompter.askSecret("Пароль (минимум 12 символов)");
    const problem =
      process.env.ALLOW_WEAK_PASSWORD === "true" ? null : passwordProblem(password);
    if (problem) {
      console.error(color.red(problem));
      process.exitCode = 1;
      return;
    }
    if ((await prompter.askSecret("Повторите пароль")) !== password) {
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
    console.log(color.green(`+ Владелец ${user.email} создан`));

    console.log(
      "\n" +
        color.bold("Готово. Осталось на стороне Meta:") +
        "\n  1. Номер должен быть в том же приложении, что и вебхук — тогда его" +
        "\n     события придут на существующий /api/whatsapp/webhook." +
        "\n  2. Подписать приложение на WABA: " +
        color.cyan("npm run whatsapp:doctor") +
        "\n\nВладелец входит на " +
        color.cyan("/login") +
        " и видит только свою клинику.",
    );
  } finally {
    prompter.close();
    await pool().end().catch(() => {});
  }
}

main().catch(async (error) => {
  console.error(color.red("Не удалось подключить клинику."));
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
  await pool().end().catch(() => {});
});
