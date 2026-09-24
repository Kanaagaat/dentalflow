import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { GET } from "@/app/api/dashboard/db-latency/route";
import { installDemoClinic, signedInCookie } from "./fixtures";

beforeEach(() => {
  installDemoClinic();
});

test("задержку до базы видит только вошедший в админку", async () => {
  const response = await GET(new Request("http://localhost/api/dashboard/db-latency"));
  assert.equal(response.status, 401);
});

test("без базы маршрут так и говорит, а не падает", async () => {
  const response = await GET(
    new Request("http://localhost/api/dashboard/db-latency", {
      headers: { cookie: await signedInCookie() },
    }),
  );
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { region: null, database: false });
});
