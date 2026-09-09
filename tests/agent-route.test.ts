import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { POST } from "@/app/api/agent/route";
import { installDemoClinic, signedInCookie } from "./fixtures";

beforeEach(() => {
  installDemoClinic();
});

async function request(body: string): Promise<Response> {
  const cookie = await signedInCookie();
  return POST(
    new Request("https://example.test/api/agent", {
      method: "POST",
      headers: { "content-type": "application/json", cookie },
      body,
    }),
  );
}

test("слишком длинное сообщение получает точную ошибку", async () => {
  const response = await request(JSON.stringify({ message: "а".repeat(2_001) }));
  assert.equal(response.status, 400);
  assert.deepEqual(await response.json(), {
    error: "Сообщение не должно превышать 2000 символов.",
  });
});

test("пустое сообщение и сломанный JSON различаются", async () => {
  const empty = await request(JSON.stringify({ message: "" }));
  assert.equal(empty.status, 400);
  assert.deepEqual(await empty.json(), { error: "Введите сообщение." });

  const whitespace = await request(JSON.stringify({ message: "   " }));
  assert.equal(whitespace.status, 400);
  assert.deepEqual(await whitespace.json(), { error: "Введите сообщение." });

  const malformed = await request("{");
  assert.equal(malformed.status, 400);
  assert.deepEqual(await malformed.json(), { error: "Некорректный запрос." });
});
