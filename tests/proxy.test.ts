/**
 * Ворота `src/proxy.ts` и планировщик.
 *
 * Vercel Cron и GitHub Actions приходят без куки сессии. Адрес задачи, не
 * внесённый в список публичных, получает от proxy 401 «Требуется вход в
 * админку» — и задача молча не выполняется. Так суточный возврат диалогов
 * агенту (`/api/agent/release-handoffs`) не сработал в продакшне ни разу, а
 * тесты его не замечали: они вызывали обработчик маршрута напрямую, в обход
 * proxy.
 */

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { test } from "node:test";
import { NextRequest } from "next/server";
import { proxy } from "@/proxy";

const ORIGIN = "https://dentalflow.example";

function passesProxy(response: Response): boolean {
  return response.headers.get("x-middleware-next") === "1";
}

function cronRequest(path: string): NextRequest {
  // Так приходит Vercel Cron: секрет в заголовке, куки нет.
  return new NextRequest(`${ORIGIN}${path}`, {
    headers: { authorization: "Bearer cron-secret" },
  });
}

test("каждая задача из vercel.json доходит до своего обработчика", () => {
  const config = JSON.parse(readFileSync(resolve("vercel.json"), "utf8")) as {
    crons?: Array<{ path: string }>;
  };
  assert.ok(config.crons?.length, "в vercel.json есть задачи планировщика");

  for (const { path } of config.crons) {
    const response = proxy(cronRequest(path));
    assert.ok(passesProxy(response), `${path}: proxy не должен требовать куку сессии`);
  }
});

test("тик напоминаний из GitHub Actions доходит до обработчика", () => {
  const workflow = readFileSync(resolve(".github/workflows/reminders.yml"), "utf8");
  const url = workflow.match(/https:\/\/[^\s'"}]+/u)?.[0];
  assert.ok(url, "в workflow указан адрес тика");

  assert.ok(passesProxy(proxy(cronRequest(new URL(url).pathname))));
});

test("данные админки без входа по-прежнему закрыты", async () => {
  const api = proxy(new NextRequest(`${ORIGIN}/api/dashboard/overview`));
  assert.equal(api.status, 401);
  assert.match(((await api.json()) as { error: string }).error, /вход/);

  const page = proxy(new NextRequest(`${ORIGIN}/dashboard/conversations`));
  assert.equal(page.status, 307);
  assert.equal(
    new URL(page.headers.get("location") ?? "").pathname,
    "/login",
  );
});
