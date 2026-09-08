/**
 * `npm run whatsapp:token` — установка токена Meta одной командой.
 *
 * Токен из «API Setup» живёт сутки, и каждое утро номер замолкает с ошибкой 190.
 * Команда принимает вставленный токен, показывает про него правду — тип, срок,
 * права, то ли это приложение и виден ли бизнес-аккаунт, — и только потом
 * записывает его в `.env.local` и в переменные деплоя.
 */

import {
  checkAccessToken,
  debugAccessToken,
  formatMetaError,
  listPhoneNumbers,
  type GraphResult,
} from "@/lib/whatsapp/meta";
import { upsertEnvValues } from "./env-file";
import { linkedVercelProject, pushVercelEnv } from "./vercel-env";
import { color, createPrompter, loadEnvFiles, parseArgs } from "./cli";

const HELP = `DentalFlow · установка токена Meta

  npm run whatsapp:token              вставить новый токен и сохранить
  npm run whatsapp:token -- --check   только проверить тот, что уже задан
  npm run whatsapp:token -- --no-vercel   не предлагать отправку в переменные деплоя

Где взять постоянный токен:
  business.facebook.com → Business settings → Users → System users →
  Add (роль Admin) → Assign assets: приложение и WhatsApp Business Account,
  полный доступ → Generate new token → приложение DentalFlow → срок Never →
  права whatsapp_business_messaging и whatsapp_business_management.

Токен вводится без эха и не передаётся аргументом: аргументы видны в истории
оболочки и в списке процессов.`;

const REQUIRED_SCOPES = ["whatsapp_business_messaging", "whatsapp_business_management"];

function fail(message: string): never {
  console.error(color.red(message));
  process.exit(1);
}

function reportError(prefix: string, result: Extract<GraphResult<unknown>, { ok: false }>) {
  console.log(color.red(`x ${prefix}: ${formatMetaError(result.error)}`));
  if (result.error.traceId) console.log(color.dim(`   fbtrace_id ${result.error.traceId}`));
}

function formatDate(unixSeconds: number): string {
  return new Date(unixSeconds * 1000).toLocaleString("ru-RU", {
    dateStyle: "long",
    timeStyle: "short",
  });
}

interface TokenVerdict {
  /** Токен рабочий: Meta его принимает и прав хватает. */
  usable: boolean;
  /** Живёт вечно. Временный тоже можно сохранить, но он снова умрёт. */
  permanent: boolean;
}

async function inspect(token: string): Promise<TokenVerdict> {
  let usable = true;
  let permanent = false;

  const debug = await debugAccessToken(token);
  if (!debug.ok) {
    reportError("Проверить токен не удалось", debug);
    return { usable: false, permanent: false };
  }

  const data = debug.data.data ?? {};
  if (data.is_valid === false) {
    console.log(color.red("x Meta считает токен недействительным."));
    return { usable: false, permanent: false };
  }

  const expires = typeof data.expires_at === "number" ? data.expires_at : 0;
  permanent = expires === 0;
  console.log(
    permanent
      ? color.green(`+ Тип ${data.type ?? "неизвестен"}, бессрочный.`)
      : color.yellow(
          `! Тип ${data.type ?? "неизвестен"}, истекает ${formatDate(expires)}. После этого номер замолчит.`,
        ),
  );

  const expectedAppId = (process.env.WHATSAPP_APP_ID ?? "").trim();
  if (expectedAppId && data.app_id && data.app_id !== expectedAppId) {
    usable = false;
    console.log(
      color.red(
        `x Токен выпущен приложением ${data.app_id}, а webhook и подписка настроены на ${expectedAppId}.`,
      ),
    );
    console.log(
      color.dim(
        "   Входящие сообщения приходят тому приложению, которое подписано на WABA. Возьмите токен того же приложения.",
      ),
    );
  } else if (data.app_id) {
    console.log(color.green(`+ Приложение ${data.app_id}${data.application ? ` (${data.application})` : ""}.`));
  }

  const granted = new Set(data.scopes ?? []);
  const missing = REQUIRED_SCOPES.filter((scope) => !granted.has(scope));
  if (missing.length > 0) {
    usable = false;
    console.log(color.red(`x Не хватает прав: ${missing.join(", ")}.`));
    console.log(
      color.dim(
        "   Перевыпустите токен и отметьте оба права на шаге Generate new token.",
      ),
    );
  } else {
    console.log(color.green("+ Права whatsapp_business_messaging и whatsapp_business_management есть."));
  }

  const identity = await checkAccessToken(token);
  if (identity.ok) {
    console.log(color.green(`+ Meta принимает токен (id ${identity.data.id ?? "?"}).`));
  } else {
    usable = false;
    reportError("Meta отклонил токен", identity);
  }

  // Настоящая проверка — видит ли токен бизнес-аккаунт. Права в списке бывают,
  // а доступ к активу System User забыли выдать, и номер не найдётся.
  const wabaId = (process.env.WHATSAPP_BUSINESS_ACCOUNT_ID ?? "").trim();
  if (!wabaId) {
    console.log(
      color.yellow("! WHATSAPP_BUSINESS_ACCOUNT_ID не задан — доступ к бизнес-аккаунту не проверен."),
    );
  } else {
    const numbers = await listPhoneNumbers(wabaId, token);
    if (!numbers.ok) {
      usable = false;
      reportError(`Бизнес-аккаунт ${wabaId} этому токену не виден`, numbers);
      console.log(
        color.dim(
          "   Business settings → Users → System users → Assign assets: добавьте WhatsApp Business Account с полным доступом.",
        ),
      );
    } else {
      const list = numbers.data.data ?? [];
      console.log(color.green(`+ Бизнес-аккаунт ${wabaId} доступен, номеров: ${list.length}.`));
      for (const number of list) {
        console.log(
          color.dim(
            `   · ${number.display_phone_number ?? "номер не указан"} · id ${number.id ?? "?"} · статус ${number.status ?? "неизвестен"} · код ${number.code_verification_status ?? "неизвестно"}`,
          ),
        );
      }
    }
  }

  return { usable, permanent };
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  if (args.has("help") || args.has("h")) {
    console.log(HELP);
    return;
  }

  loadEnvFiles();
  console.log("");
  console.log(color.bold("DentalFlow · токен Meta"));
  console.log("");

  if (args.has("check")) {
    const current = (process.env.WHATSAPP_ACCESS_TOKEN ?? "").trim();
    if (!current) fail("WHATSAPP_ACCESS_TOKEN не задан — проверять нечего.");
    const verdict = await inspect(current);
    console.log("");
    console.log(verdict.usable ? color.green("Токен рабочий.") : color.red("Токен не годится."));
    process.exitCode = verdict.usable ? 0 : 1;
    return;
  }

  const prompter = createPrompter();
  try {
    console.log(color.dim("Токен не отображается при вводе. Вставьте и нажмите Enter."));
    const token = (await prompter.askSecret("Токен Meta")).replace(/\s+/g, "");
    if (!token) fail("Пустой ввод.");
    if (!token.startsWith("EA")) {
      console.log(
        color.yellow("! Токены Meta начинаются с EA. Проверьте, что скопирован именно токен."),
      );
    }

    console.log("");
    const verdict = await inspect(token);
    console.log("");

    if (!verdict.usable) {
      if (!(await prompter.confirm("Токен не прошёл проверку. Всё равно сохранить", false))) {
        fail("Отменено. Ничего не записано.");
      }
    } else if (!verdict.permanent) {
      console.log(
        color.yellow(
          "Это временный токен: через сутки номер снова замолчит. Постоянный выпускается\nв Business settings → Users → System users (см. --help).",
        ),
      );
      if (!(await prompter.confirm("Сохранить временный токен", true))) {
        fail("Отменено. Ничего не записано.");
      }
    }

    const changed = upsertEnvValues({ WHATSAPP_ACCESS_TOKEN: token });
    console.log(
      changed.length > 0
        ? color.green("+ Записан в .env.local.")
        : color.dim("В .env.local уже лежал этот же токен."),
    );

    const project = linkedVercelProject();
    if (!args.has("no-vercel") && project) {
      console.log("");
      if (await prompter.confirm(`Отправить токен в переменные production проекта ${project}`)) {
        const pushed = await pushVercelEnv("WHATSAPP_ACCESS_TOKEN", token);
        if (pushed.ok) {
          console.log(color.green("+ Переменная обновлена на Vercel."));
          console.log(
            color.yellow(
              "  Переменные подхватываются только новым деплоем: npx vercel deploy --prod",
            ),
          );
        } else {
          console.log(color.red(`x Не удалось обновить: ${pushed.message}`));
        }
      }
    }

    console.log("");
    console.log(`Дальше: ${color.cyan("npm run whatsapp:doctor")}`);
    console.log("");
  } finally {
    prompter.close();
  }
}

main().catch((error: unknown) => {
  console.error(color.red(error instanceof Error ? error.message : String(error)));
  process.exitCode = 1;
});
