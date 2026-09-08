/**
 * `npm run whatsapp:register` — пошаговая регистрация номера в Cloud API.
 *
 * Пять шагов Meta: добавить номер в WABA → запросить код → подтвердить код →
 * зарегистрировать номер с PIN → подписать приложение на webhook. Каждый шаг
 * спрашивает подтверждение и показывает настоящую ошибку Meta, а не «401».
 */

import { formatPhone, phoneKey } from "@/lib/data/phone";
import {
  addPhoneNumber,
  checkAccessToken,
  formatMetaError,
  getPhoneNumberInfo,
  listPhoneNumbers,
  registerPhoneNumber,
  requestVerificationCode,
  subscribeApp,
  verifyCode,
  type GraphResult,
  type PhoneNumberInfo,
} from "@/lib/whatsapp/meta";
import { upsertEnvValues } from "./env-file";
import { linkedVercelProject, pushVercelEnv } from "./vercel-env";
import { color, createPrompter, loadEnvFiles, parseArgs, type Prompter } from "./cli";

const HELP = `DentalFlow · регистрация номера WhatsApp

  npm run whatsapp:register
  npm run whatsapp:register -- --phone 87001234567 --name "Семейная стоматология"
  npm run whatsapp:register -- --phone-number-id 123456789012345
  npm run whatsapp:register -- --method VOICE

Флаги:
  --phone            номер в любом формате: 87001234567, +7 700 123 45 67
  --name             отображаемое имя бизнеса (его проверяет Meta)
  --phone-number-id  пропустить добавление, продолжить с существующим номером
  --method           SMS (по умолчанию) или VOICE
PIN передаётся только через WHATSAPP_REGISTER_PIN в .env.local — не через аргумент
командной строки, где он попадает в shell history и список процессов.

Нужны WHATSAPP_ACCESS_TOKEN, WHATSAPP_BUSINESS_ACCOUNT_ID и WHATSAPP_REGISTER_PIN.`;

function fail(message: string): never {
  console.error(color.red(message));
  process.exit(1);
}

/** Печатает ошибку Meta целиком: подсказка, код, fbtrace_id. */
function reportError(prefix: string, result: Extract<GraphResult<unknown>, { ok: false }>) {
  console.log(color.red(`${prefix}: ${formatMetaError(result.error)}`));
  if (result.error.traceId) {
    console.log(color.dim(`   fbtrace_id ${result.error.traceId}`));
  }
}

function describeNumber(info: PhoneNumberInfo): string {
  return [
    info.display_phone_number ?? "номер не указан",
    info.verified_name ? `«${info.verified_name}»` : null,
    `id ${info.id ?? "?"}`,
    `статус ${info.status ?? "неизвестен"}`,
    `платформа ${info.platform_type ?? "неизвестна"}`,
    `код ${info.code_verification_status ?? "неизвестно"}`,
  ]
    .filter(Boolean)
    .join(" · ");
}

/** Meta принимает код страны и национальный номер отдельно. */
function splitPhone(raw: string): { countryCode: string; national: string } | null {
  const digits = phoneKey(raw);
  if (digits.length === 11 && digits.startsWith("7")) {
    return { countryCode: "7", national: digits.slice(1) };
  }
  if (digits.length < 8) return null;
  // Для остальных стран код спрашиваем отдельно — угадывать длину нельзя.
  return { countryCode: "", national: digits };
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  if (args.has("help") || args.has("h")) {
    console.log(HELP);
    return;
  }

  loadEnvFiles();
  const wabaId = (process.env.WHATSAPP_BUSINESS_ACCOUNT_ID ?? "").trim();
  if (!process.env.WHATSAPP_ACCESS_TOKEN) {
    fail(
      "Нет WHATSAPP_ACCESS_TOKEN. Постоянный токен: WhatsApp Business Manager → Users → System users → Generate token,\nправа whatsapp_business_messaging и whatsapp_business_management.",
    );
  }
  if (!wabaId) {
    fail(
      "Нет WHATSAPP_BUSINESS_ACCOUNT_ID. Это идентификатор WABA: WhatsApp Manager → Settings → Business account ID.",
    );
  }

  console.log("");
  console.log(color.bold("DentalFlow · регистрация номера WhatsApp"));
  console.log("");

  const identity = await checkAccessToken();
  if (!identity.ok) {
    reportError("Токен не принят", identity);
    process.exit(1);
  }
  console.log(color.green(`+ Токен принят Meta (id ${identity.data.id ?? "?"}).`));

  const prompter = createPrompter();
  try {
    let phoneNumberId = (args.get("phone-number-id") ?? "").trim();

    if (!phoneNumberId) {
      const existing = await listPhoneNumbers(wabaId);
      if (!existing.ok) {
        reportError("Не удалось получить список номеров WABA", existing);
        process.exit(1);
      }
      const numbers = existing.data.data ?? [];
      if (numbers.length > 0) {
        console.log("");
        console.log(color.bold("Номера в этом бизнес-аккаунте"));
        for (const number of numbers) console.log(`  · ${describeNumber(number)}`);
      } else {
        console.log(color.dim("В бизнес-аккаунте пока нет номеров."));
      }

      console.log("");
      const rawPhone = args.get("phone") ?? (await prompter.ask("Номер телефона", "87001234567"));
      const split = splitPhone(rawPhone);
      if (!split) fail(`Не удалось разобрать номер: ${rawPhone}`);

      const match = numbers.find(
        (number) => phoneKey(number.display_phone_number ?? "") === phoneKey(rawPhone),
      );
      if (match?.id) {
        phoneNumberId = match.id;
        console.log(
          color.green(`+ Номер ${formatPhone(rawPhone)} уже в WABA, id ${phoneNumberId}.`),
        );
      } else {
        const countryCode =
          split.countryCode || (await prompter.ask("Код страны без плюса", "7"));
        const verifiedName =
          args.get("name") ?? (await prompter.ask("Отображаемое имя бизнеса"));
        if (!verifiedName) fail("Отображаемое имя обязательно: его проверяет Meta.");

        console.log("");
        console.log(
          `Шаг 1. Добавить ${color.bold(formatPhone(rawPhone))} в WABA ${wabaId} под именем «${verifiedName}».`,
        );
        if (!(await prompter.confirm("Выполнить"))) fail("Отменено.");

        const added = await addPhoneNumber({
          businessAccountId: wabaId,
          countryCode,
          phoneNumber: split.national,
          verifiedName,
        });
        if (!added.ok) {
          reportError("Не удалось добавить номер", added);
          console.log(
            color.dim(
              "   Частые причины: номер уже используется в другом WABA; имя не прошло проверку;\n   у System User нет прав на этот бизнес-аккаунт.",
            ),
          );
          process.exit(1);
        }
        phoneNumberId = added.data.id ?? "";
        if (!phoneNumberId) fail("Meta не вернул идентификатор номера.");
        console.log(color.green(`+ Номер добавлен, id ${phoneNumberId}.`));
      }
    }

    const info = await getPhoneNumberInfo(phoneNumberId);
    if (info.ok) {
      console.log("");
      console.log(color.dim(`Текущее состояние: ${describeNumber(info.data)}`));
    }
    const alreadyVerified = info.ok && info.data.code_verification_status === "VERIFIED";

    let skipVerification = alreadyVerified;
    if (alreadyVerified) {
      console.log(color.green("+ Номер уже подтверждён кодом, шаги 2–3 можно пропустить."));
      skipVerification = !(await prompter.confirm("Всё равно запросить новый код", false));
    }

    if (!skipVerification) {
      const method = (args.get("method") ?? "SMS").toUpperCase() === "VOICE" ? "VOICE" : "SMS";
      console.log("");
      console.log(
        `Шаг 2. Запросить код подтверждения (${method}, язык ru) на номер id ${phoneNumberId}.`,
      );
      if (!(await prompter.confirm("Выполнить"))) fail("Отменено.");

      const requested = await requestVerificationCode({
        phoneNumberId,
        method,
        locale: "ru_RU",
      });
      if (!requested.ok) {
        reportError("Код не отправлен", requested);
        console.log(
          color.dim(
            "   Если номер уже подтверждён, повторный запрос кода Meta отклоняет — переходите к шагу 4.",
          ),
        );
        process.exit(1);
      }
      console.log(color.green(`+ Код отправлен. Проверьте ${method === "SMS" ? "SMS" : "звонок"}.`));

      console.log("");
      console.log("Шаг 3. Подтвердить код.");
      let verified = false;
      for (let attempt = 0; attempt < 3 && !verified; attempt += 1) {
        const code = (await prompter.ask("Код из сообщения")).replace(/\D/g, "");
        if (!code) {
          console.log(color.yellow("Пустой код."));
          continue;
        }
        const result = await verifyCode(phoneNumberId, code);
        if (result.ok) {
          verified = true;
          console.log(color.green("+ Код принят."));
        } else {
          reportError("Код не принят", result);
        }
      }
      if (!verified) fail("Три неудачные попытки. Запустите команду заново.");
    }

    console.log("");
    console.log(
      "Шаг 4. Регистрация номера в Cloud API. PIN — двухшаговая проверка WhatsApp:\n" +
        color.dim(
          "        придумайте шесть цифр и сохраните их. Тот же PIN понадобится при\n        повторной регистрации номера.",
        ),
    );
    const pin = (process.env.WHATSAPP_REGISTER_PIN ?? "").trim();
    if (!/^\d{6}$/.test(pin)) {
      fail(
        "WHATSAPP_REGISTER_PIN должен состоять ровно из шести цифр. Сохраните его в .env.local; не передавайте PIN через --pin.",
      );
    }
    if (!(await prompter.confirm("Зарегистрировать номер"))) fail("Отменено.");

    const registered = await registerPhoneNumber(phoneNumberId, pin);
    if (!registered.ok) {
      reportError("Регистрация не прошла", registered);
      process.exit(1);
    }
    console.log(color.green("+ Номер зарегистрирован в Cloud API."));

    console.log("");
    console.log(`Шаг 5. Подписать приложение на события WABA ${wabaId}.`);
    if (await prompter.confirm("Выполнить")) {
      const subscribed = await subscribeApp(wabaId);
      if (subscribed.ok) {
        console.log(color.green("+ Приложение подписано: входящие сообщения пойдут в webhook."));
      } else {
        reportError("Подписка не оформлена", subscribed);
      }
    }

    // Раньше id номера печатался с просьбой перенести его руками. Именно на этом
    // шаге деплой оставался со старым номером, а доктор локально был зелёным.
    console.log("");
    console.log(color.bold(`Шаг 6. Записать WHATSAPP_PHONE_NUMBER_ID=${phoneNumberId}.`));
    if (await prompter.confirm("Сохранить в .env.local")) {
      const changed = upsertEnvValues({ WHATSAPP_PHONE_NUMBER_ID: phoneNumberId });
      console.log(
        changed.length > 0
          ? color.green("+ Записано в .env.local.")
          : color.dim("В .env.local уже стоял этот номер."),
      );
    }

    const project = linkedVercelProject();
    if (project && (await prompter.confirm(`Отправить в переменные production проекта ${project}`))) {
      const pushed = await pushVercelEnv("WHATSAPP_PHONE_NUMBER_ID", phoneNumberId);
      if (pushed.ok) {
        console.log(color.green("+ Переменная обновлена на Vercel."));
        console.log(
          color.yellow("  Подхватится только новым деплоем: npx vercel deploy --prod"),
        );
      } else {
        console.log(color.red(`x Не удалось обновить: ${pushed.message}`));
      }
    }

    console.log("");
    console.log(color.bold("Готово."));
    console.log(`  Проверить связку целиком: ${color.cyan("npm run whatsapp:doctor")}`);
    console.log("");
    console.log(
      color.dim(
        "Ответы уходят пациенту только в режиме «Автоответы» (/dashboard/settings).\nВ режиме черновиков агент отвечает в админку, а не в WhatsApp.",
      ),
    );
    console.log("");
  } finally {
    prompter.close();
  }
}

main().catch((error: unknown) => {
  console.error(color.red(error instanceof Error ? error.message : String(error)));
  process.exitCode = 1;
});
