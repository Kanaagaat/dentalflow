import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import {
  DEFAULT_GATEWAY_MODEL,
  DEFAULT_OPENAI_MODEL,
  getAIModelStatus,
  isAIModelConfigured,
} from "@/lib/agent/model-provider";

const ORIGINAL_ENV = {
  openai: process.env.OPENAI_API_KEY,
  gateway: process.env.AI_GATEWAY_API_KEY,
  oidc: process.env.VERCEL_OIDC_TOKEN,
  model: process.env.AI_MODEL,
};

function clearModelEnvironment(): void {
  delete process.env.OPENAI_API_KEY;
  delete process.env.AI_GATEWAY_API_KEY;
  delete process.env.VERCEL_OIDC_TOKEN;
  delete process.env.AI_MODEL;
}

function restore(name: string, value: string | undefined): void {
  if (value === undefined) delete process.env[name];
  else process.env[name] = value;
}

afterEach(() => {
  restore("OPENAI_API_KEY", ORIGINAL_ENV.openai);
  restore("AI_GATEWAY_API_KEY", ORIGINAL_ENV.gateway);
  restore("VERCEL_OIDC_TOKEN", ORIGINAL_ENV.oidc);
  restore("AI_MODEL", ORIGINAL_ENV.model);
});

test("без ключа агент явно работает в fallback", () => {
  clearModelEnvironment();
  assert.deepEqual(getAIModelStatus(), {
    provider: "fallback",
    model: DEFAULT_OPENAI_MODEL,
    configured: false,
    usesLegacyVariable: false,
  });
  assert.equal(isAIModelConfigured(), false);
});

test("прямой OpenAI ключ использует model id без префикса провайдера", () => {
  clearModelEnvironment();
  process.env.OPENAI_API_KEY = "sk-test-direct-key";
  process.env.AI_MODEL = "openai/gpt-5.6-luna";
  assert.deepEqual(getAIModelStatus(), {
    provider: "openai",
    model: DEFAULT_OPENAI_MODEL,
    configured: true,
    usesLegacyVariable: false,
  });
});

test("ранее сохранённый OpenAI ключ в gateway-переменной продолжает работать", () => {
  clearModelEnvironment();
  process.env.AI_GATEWAY_API_KEY = "sk-test-legacy-key";
  assert.deepEqual(getAIModelStatus(), {
    provider: "openai",
    model: DEFAULT_OPENAI_MODEL,
    configured: true,
    usesLegacyVariable: true,
  });
});

test("настоящий Vercel Gateway получает model id с префиксом", () => {
  clearModelEnvironment();
  process.env.AI_GATEWAY_API_KEY = "vck_test_gateway_key";
  process.env.AI_MODEL = DEFAULT_OPENAI_MODEL;
  assert.deepEqual(getAIModelStatus(), {
    provider: "vercel_gateway",
    model: DEFAULT_GATEWAY_MODEL,
    configured: true,
    usesLegacyVariable: false,
  });
});
