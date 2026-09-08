import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { upsertEnvValues } from "../scripts/env-file";

function withFile(contents: string): string {
  const dir = mkdtempSync(join(tmpdir(), "dentalflow-env-"));
  const path = join(dir, ".env.local");
  writeFileSync(path, contents);
  return path;
}

test("значение заменяется на месте, комментарии и порядок остаются", () => {
  const path = withFile(
    ["# Meta", "WHATSAPP_ACCESS_TOKEN=EAold", "WHATSAPP_GRAPH_VERSION=v25.0", ""].join("\n"),
  );

  const changed = upsertEnvValues({ WHATSAPP_ACCESS_TOKEN: "EAnew" }, path);

  assert.deepEqual(changed, ["WHATSAPP_ACCESS_TOKEN"]);
  assert.equal(
    readFileSync(path, "utf8"),
    ["# Meta", "WHATSAPP_ACCESS_TOKEN=EAnew", "WHATSAPP_GRAPH_VERSION=v25.0", ""].join("\n"),
  );
});

test("новый ключ дописывается в конец, существующие не трогаются", () => {
  const path = withFile("DATABASE_URL=postgres://localhost/db\n");

  const changed = upsertEnvValues({ WHATSAPP_PHONE_NUMBER_ID: "123" }, path);

  assert.deepEqual(changed, ["WHATSAPP_PHONE_NUMBER_ID"]);
  const text = readFileSync(path, "utf8");
  assert.match(text, /^DATABASE_URL=postgres:\/\/localhost\/db$/m);
  assert.match(text, /^WHATSAPP_PHONE_NUMBER_ID=123$/m);
});

test("повторная запись того же значения ничего не меняет", () => {
  const path = withFile("WHATSAPP_ACCESS_TOKEN=EAsame\n");

  assert.deepEqual(upsertEnvValues({ WHATSAPP_ACCESS_TOKEN: "EAsame" }, path), []);
  assert.equal(readFileSync(path, "utf8"), "WHATSAPP_ACCESS_TOKEN=EAsame\n");
});

test("export и пробелы вокруг знака равенства распознаются как тот же ключ", () => {
  const path = withFile("export WHATSAPP_ACCESS_TOKEN = EAold\n");

  upsertEnvValues({ WHATSAPP_ACCESS_TOKEN: "EAnew" }, path);

  // Ключ найден и заменён один раз, а не продублирован ниже.
  const lines = readFileSync(path, "utf8").split("\n").filter(Boolean);
  assert.deepEqual(lines, ["WHATSAPP_ACCESS_TOKEN=EAnew"]);
});

test("значение с пробелом или решёткой сохраняется в кавычках", () => {
  const path = withFile("");

  upsertEnvValues({ WHATSAPP_VERIFIED_NAME: "Семейная стоматология #1" }, path);

  assert.match(readFileSync(path, "utf8"), /^WHATSAPP_VERIFIED_NAME="Семейная стоматология #1"$/m);
});

test("файл с токеном закрывается от других пользователей машины", () => {
  const path = withFile("");
  upsertEnvValues({ WHATSAPP_ACCESS_TOKEN: "EAtoken" }, path);

  assert.equal(statSync(path).mode & 0o077, 0);
});
