import { randomBytes, scrypt, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";

const scryptAsync = promisify(scrypt);

const KEY_LENGTH = 64;
const SALT_LENGTH = 16;

/**
 * Пароли администраторов.
 *
 * scrypt, а не sha256: обычный хеш подбирается на видеокарте миллиардами вариантов
 * в секунду, а scrypt требует памяти на каждую попытку и делает перебор дорогим.
 * Соль своя у каждого пароля — иначе одинаковые пароли дают одинаковый хеш, и одна
 * подобранная запись вскрывает все остальные.
 */
export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(SALT_LENGTH);
  const derived = (await scryptAsync(password, salt, KEY_LENGTH)) as Buffer;
  return `scrypt$${salt.toString("hex")}$${derived.toString("hex")}`;
}

export async function verifyPassword(
  password: string,
  stored: string,
): Promise<boolean> {
  const [scheme, saltHex, hashHex] = stored.split("$");
  if (scheme !== "scrypt" || !saltHex || !hashHex) return false;

  const expected = Buffer.from(hashHex, "hex");
  if (expected.length !== KEY_LENGTH) return false;

  const derived = (await scryptAsync(
    password,
    Buffer.from(saltHex, "hex"),
    KEY_LENGTH,
  )) as Buffer;

  // Побайтовое сравнение с ранним выходом измеряется секундомером: по времени
  // ответа можно восстанавливать хеш символ за символом.
  return timingSafeEqual(derived, expected);
}

export function passwordProblem(password: string): string | null {
  if (password.length < 12) return "Пароль должен быть не короче 12 символов.";
  if (!/[a-zа-яё]/i.test(password)) return "Добавьте в пароль буквы.";
  if (!/\d/.test(password)) return "Добавьте в пароль хотя бы одну цифру.";
  return null;
}
