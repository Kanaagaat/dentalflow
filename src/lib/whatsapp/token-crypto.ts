import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

/**
 * Шифрование токенов доступа WhatsApp, которые лежат в `whatsapp_channels`.
 *
 * Токен клиники — это право писать её пациентам от её имени, поэтому в базе он
 * не должен лежать открытым: дамп базы (бэкап, утёкшая реплика, доступ на чтение
 * у подрядчика) иначе сразу даёт этот доступ. Ключ живёт только в окружении
 * приложения, и в дампе его нет.
 *
 * AES-256-GCM, а не просто AES-CBC: GCM вместе с шифрованием даёт тег
 * аутентичности, поэтому подменённую строку в базе расшифровка отвергает, а не
 * возвращает мусор, который потом уйдёт в заголовок Authorization.
 */

const ALGORITHM = "aes-256-gcm";
const IV_BYTES = 12; // Рекомендованная для GCM длина: 96 бит.
const PREFIX = "v1";

/**
 * Ключ из `WHATSAPP_TOKEN_KEY` — 32 байта в base64.
 *
 * Возвращает null, а не бросает: без ключа продукт остаётся работоспособным,
 * просто каналы ходят под общим `WHATSAPP_ACCESS_TOKEN`, как до появления
 * реестра номеров. Падать на старте из-за незаданной переменной значило бы
 * уронить работающую одноклиничную установку при выкатке этой версии.
 */
function tokenKey(): Buffer | null {
  const raw = process.env.WHATSAPP_TOKEN_KEY?.trim();
  if (!raw) return null;

  const key = Buffer.from(raw, "base64");
  if (key.length !== 32) {
    // Тихо игнорировать нельзя: с коротким ключом токены молча перестали бы
    // шифроваться, и об этом узнали бы только из дампа базы.
    throw new Error(
      "WHATSAPP_TOKEN_KEY должен быть 32 байтами в base64. " +
        "Сгенерировать: node -e \"console.log(require('crypto').randomBytes(32).toString('base64'))\"",
    );
  }
  return key;
}

export function hasTokenKey(): boolean {
  return tokenKey() !== null;
}

/**
 * Шифрует токен для хранения. Бросает без ключа: молча сохранить токен открытым
 * хуже, чем отказать в сохранении канала.
 */
export function encryptToken(plain: string): string {
  const key = tokenKey();
  if (!key) {
    throw new Error(
      "WHATSAPP_TOKEN_KEY не задан — токен канала негде зашифровать. " +
        "Задайте ключ или оставьте токен пустым, тогда канал будет ходить под " +
        "общим WHATSAPP_ACCESS_TOKEN.",
    );
  }

  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv(ALGORITHM, key, iv);
  const encrypted = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();

  // Версия в начале строки: смена алгоритма потом не потребует гадать, чем
  // зашифрована конкретная строка, — старые расшифруются старым кодом.
  return [
    PREFIX,
    iv.toString("base64"),
    tag.toString("base64"),
    encrypted.toString("base64"),
  ].join(".");
}

/**
 * Расшифровывает токен канала.
 *
 * Возвращает null на пустой строке, отсутствующем ключе и повреждённом
 * шифротексте — вызывающий код в этом случае откатывается на общий токен из
 * окружения. Исключение здесь роняло бы обработку входящего сообщения целиком,
 * то есть пациент не получил бы ответа вовсе.
 */
export function decryptToken(stored: string): string | null {
  if (!stored) return null;

  const key = tokenKey();
  if (!key) return null;

  const parts = stored.split(".");
  if (parts.length !== 4 || parts[0] !== PREFIX) return null;

  try {
    const decipher = createDecipheriv(
      ALGORITHM,
      key,
      Buffer.from(parts[1], "base64"),
    );
    decipher.setAuthTag(Buffer.from(parts[2], "base64"));
    return Buffer.concat([
      decipher.update(Buffer.from(parts[3], "base64")),
      decipher.final(),
    ]).toString("utf8");
  } catch {
    // Не тот ключ или подменённая строка. Причину не логируем с содержимым:
    // в логи не должен попадать ни шифротекст, ни его длина.
    console.error("[whatsapp] токен канала не расшифровывается");
    return null;
  }
}
