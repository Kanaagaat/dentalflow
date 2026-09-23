/**
 * Находки аудита безопасности: открытый редирект после входа, формулы в
 * выгрузке CSV, роль «просмотр» с правами владельца, испорченная кука как
 * ошибка сервера, общий токен вместо нерасшифрованного токена канала и
 * отсутствие запрета на встраивание админки в чужую страницу.
 */

import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { GET as exportRoute } from "@/app/api/export/route";
import {
  GET as clinicGet,
  PATCH as clinicPatch,
} from "@/app/api/dashboard/clinic/route";
import { safeRedirectPath } from "@/lib/auth/redirect";
import { currentUser, createSessionToken, sessionCookieHeader } from "@/lib/auth/session";
import { authStore } from "@/lib/auth/store";
import { hashPassword } from "@/lib/auth/password";
import { clearFailures, isThrottled, registerFailure } from "@/lib/auth/throttle";
import { csvCell } from "@/lib/export/csv";
import { dentalRepository } from "@/lib/data/repository";
import { PRIMARY_CLINIC_ID } from "@/lib/data/clinic";
import { sendingToken, type WhatsAppChannel } from "@/lib/whatsapp/channels";
import { sendWhatsAppText } from "@/lib/whatsapp/meta";
import nextConfig from "../next.config.mjs";
import { installDemoClinic, signedInCookie } from "./fixtures";

beforeEach(() => {
  installDemoClinic();
});

test("после входа уводит только на свой сайт", () => {
  assert.equal(safeRedirectPath("/dashboard/schedule?view=week"), "/dashboard/schedule?view=week");
  for (const hostile of ["//evil.example", "/\\evil.example", "https://evil.example", "/\\/evil.example", "evil"]) {
    assert.equal(safeRedirectPath(hostile), "/dashboard", hostile);
  }
  assert.equal(safeRedirectPath(undefined), "/dashboard");
});

test("текст пациента в CSV не превращается в формулу", async () => {
  assert.equal(csvCell('=HYPERLINK("https://evil.example")'), `"'=HYPERLINK(""https://evil.example"")"`);
  for (const prefix of ["+", "-", "@", "\t"]) {
    assert.ok(csvCell(`${prefix}1`).startsWith(`"'`), JSON.stringify(prefix));
  }
  assert.equal(csvCell("Здравствуйте"), '"Здравствуйте"');

  await dentalRepository.ensureConversation(PRIMARY_CLINIC_ID, "wa_77001230099", "Пациент", "77001230099");
  await dentalRepository.addMessage(PRIMARY_CLINIC_ID, "wa_77001230099", {
    role: "patient",
    body: "=1+2",
  });
  const response = await exportRoute(
    new Request("https://example.test/api/export?format=csv", {
      headers: { cookie: await signedInCookie() },
    }),
  );
  assert.match(await response.text(), /"'=1\+2"/);
});

async function viewerCookie(): Promise<string> {
  const user = await authStore().createUser({
    clinicId: PRIMARY_CLINIC_ID,
    email: "viewer@dentalflow.test",
    passwordHash: await hashPassword("просмотр-пароль-12345"),
    role: "viewer",
  });
  const { token } = await createSessionToken(user);
  return sessionCookieHeader(token);
}

test("роль «просмотр» читает, но не меняет данные клиники", async () => {
  const cookie = await viewerCookie();
  const url = "https://example.test/api/dashboard/clinic";

  const read = await clinicGet(new Request(url, { headers: { cookie } }));
  assert.equal(read.status, 200);

  const write = await clinicPatch(
    new Request(url, {
      method: "PATCH",
      headers: { cookie, "content-type": "application/json" },
      body: JSON.stringify({ name: "Чужое название" }),
    }) as never,
  );
  assert.equal(write.status, 403);
  assert.notEqual((await dentalRepository.getClinic(PRIMARY_CLINIC_ID)).name, "Чужое название");
});

test("испорченная кука — это «не вошёл», а не ошибка сервера", async () => {
  const user = await currentUser(
    new Request("https://example.test/", { headers: { cookie: "dentalflow_session=%E0%A4%A" } }),
  );
  assert.equal(user, null);
});

test("нерасшифрованный токен канала не подменяется общим", async () => {
  const channel: WhatsAppChannel = {
    phoneNumberId: "phone-x",
    clinicId: PRIMARY_CLINIC_ID,
    wabaId: "",
    displayPhone: "",
    accessToken: null,
    tokenUnreadable: true,
    reminderTemplate: "appointment_reminder_ru",
    reminderLanguage: "ru",
    status: "active",
  };
  assert.equal(sendingToken(channel), null);
  assert.equal(sendingToken({ ...channel, tokenUnreadable: false }), undefined);

  const originalFetch = globalThis.fetch;
  const originalToken = process.env.WHATSAPP_ACCESS_TOKEN;
  let called = false;
  globalThis.fetch = (async () => {
    called = true;
    return new Response("{}");
  }) as typeof fetch;
  process.env.WHATSAPP_ACCESS_TOKEN = "shared-token";
  try {
    const result = await sendWhatsAppText("77000000000", "Тест", "phone-x", sendingToken(channel));
    assert.equal(result.sent, false);
    assert.equal(called, false, "запрос в Meta под общим токеном не уходит");
  } finally {
    globalThis.fetch = originalFetch;
    if (originalToken === undefined) delete process.env.WHATSAPP_ACCESS_TOKEN;
    else process.env.WHATSAPP_ACCESS_TOKEN = originalToken;
  }
});

test("после десяти неудачных попыток вход с адреса закрыт", async () => {
  const key = "203.0.113.7";
  await clearFailures(key);
  for (let attempt = 0; attempt < 10; attempt += 1) await registerFailure(key);
  assert.equal(await isThrottled(key), true);
  await clearFailures(key);
  assert.equal(await isThrottled(key), false);
});

test("админку нельзя встроить в чужую страницу", async () => {
  const rules = await nextConfig.headers?.();
  const headers = rules?.find((rule) => rule.source === "/:path*")?.headers ?? [];
  const value = (key: string) => headers.find((item) => item.key === key)?.value;
  assert.match(value("Content-Security-Policy") ?? "", /frame-ancestors 'none'/);
  assert.equal(value("X-Frame-Options"), "DENY");
  assert.equal(value("X-Content-Type-Options"), "nosniff");
});
