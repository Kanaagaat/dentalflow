import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { beforeEach, test } from "node:test";
import { decryptToken, encryptToken, hasTokenKey } from "@/lib/whatsapp/token-crypto";

const KEY = randomBytes(32).toString("base64");
const OTHER_KEY = randomBytes(32).toString("base64");
const ORIGINAL = process.env.WHATSAPP_TOKEN_KEY;

beforeEach(() => {
  process.env.WHATSAPP_TOKEN_KEY = KEY;
});

process.on("exit", () => {
  if (ORIGINAL === undefined) delete process.env.WHATSAPP_TOKEN_KEY;
  else process.env.WHATSAPP_TOKEN_KEY = ORIGINAL;
});

test("токен возвращается из шифротекста без изменений", () => {
  const token = "EAAG" + "x".repeat(180);
  const stored = encryptToken(token);
  assert.notEqual(stored, token);
  assert.ok(!stored.includes(token), "открытый токен не должен попасть в строку");
  assert.equal(decryptToken(stored), token);
});

test("два шифрования одного токена дают разные строки", () => {
  // Иначе одинаковые строки в базе выдавали бы, что у двух клиник один токен.
  assert.notEqual(encryptToken("EAAtest"), encryptToken("EAAtest"));
});

test("чужой ключ не расшифровывает, а отказывает", () => {
  const stored = encryptToken("EAAtest");
  process.env.WHATSAPP_TOKEN_KEY = OTHER_KEY;
  assert.equal(decryptToken(stored), null);
});

test("подмена шифротекста в базе не проходит проверку подлинности", () => {
  // GCM отвергает изменённые данные. Без этого подменённая строка вернулась бы
  // мусором и ушла в заголовок Authorization.
  const stored = encryptToken("EAAtest");
  const parts = stored.split(".");
  const tampered = Buffer.from(parts[3], "base64");
  tampered[0] ^= 0xff;
  parts[3] = tampered.toString("base64");
  assert.equal(decryptToken(parts.join(".")), null);
});

test("без ключа шифрование отказывает, а расшифровка молчит", () => {
  const stored = encryptToken("EAAtest");
  delete process.env.WHATSAPP_TOKEN_KEY;

  assert.equal(hasTokenKey(), false);
  // Отказ, а не тихое сохранение открытого токена.
  assert.throws(() => encryptToken("EAAtest"), /WHATSAPP_TOKEN_KEY/);
  // Расшифровка возвращает null: вызывающий откатится на общий токен, а не
  // уронит обработку сообщения пациента.
  assert.equal(decryptToken(stored), null);
  assert.equal(decryptToken(""), null);
});

test("ключ неверной длины называет проблему, а не шифрует слабее", () => {
  process.env.WHATSAPP_TOKEN_KEY = randomBytes(16).toString("base64");
  assert.throws(() => hasTokenKey(), /32 байтами/);
});
