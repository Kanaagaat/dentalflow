import { createOpenAI } from "@ai-sdk/openai";

export const DEFAULT_OPENAI_MODEL = "gpt-5.6-luna";
export const DEFAULT_GATEWAY_MODEL = `openai/${DEFAULT_OPENAI_MODEL}`;

export type AIModelProvider = "openai" | "vercel_gateway" | "fallback";

export interface AIModelStatus {
  provider: AIModelProvider;
  model: string;
  configured: boolean;
  usesLegacyVariable: boolean;
}

function environmentValue(name: string): string | undefined {
  const value = process.env[name]?.trim();
  return value || undefined;
}

function looksLikeDirectOpenAIKey(value: string | undefined): boolean {
  return Boolean(value?.startsWith("sk-"));
}

function directOpenAIKey(): { value?: string; usesLegacyVariable: boolean } {
  const explicit = environmentValue("OPENAI_API_KEY");
  if (explicit) return { value: explicit, usesLegacyVariable: false };

  // Backward compatibility for an early setup screen that stored a direct
  // OpenAI key under the Vercel AI Gateway variable name.
  const legacy = environmentValue("AI_GATEWAY_API_KEY");
  if (looksLikeDirectOpenAIKey(legacy)) {
    return { value: legacy, usesLegacyVariable: true };
  }
  return { usesLegacyVariable: false };
}

function directModelId(configuredModel: string | undefined): string {
  const model = configuredModel || DEFAULT_OPENAI_MODEL;
  return model.startsWith("openai/") ? model.slice("openai/".length) : model;
}

function gatewayModelId(configuredModel: string | undefined): string {
  const model = configuredModel || DEFAULT_GATEWAY_MODEL;
  return model.includes("/") ? model : `openai/${model}`;
}

export function getAIModelStatus(): AIModelStatus {
  const configuredModel = environmentValue("AI_MODEL");
  const direct = directOpenAIKey();
  if (direct.value) {
    return {
      provider: "openai",
      model: directModelId(configuredModel),
      configured: true,
      usesLegacyVariable: direct.usesLegacyVariable,
    };
  }

  if (environmentValue("AI_GATEWAY_API_KEY") || environmentValue("VERCEL_OIDC_TOKEN")) {
    return {
      provider: "vercel_gateway",
      model: gatewayModelId(configuredModel),
      configured: true,
      usesLegacyVariable: false,
    };
  }

  return {
    provider: "fallback",
    model: directModelId(configuredModel),
    configured: false,
    usesLegacyVariable: false,
  };
}

export function isAIModelConfigured(): boolean {
  return getAIModelStatus().configured;
}

export function resolveDentalLanguageModel() {
  const status = getAIModelStatus();
  if (status.provider === "openai") {
    return createOpenAI({ apiKey: directOpenAIKey().value })(status.model);
  }
  return status.model;
}

/**
 * Модель для классификатора безопасности.
 *
 * По умолчанию та же, что у агента, и через того же провайдера: у клиники с
 * прямым ключом OpenAI не должно оказаться так, что агент работает, а проверка
 * молча выключена, потому что искала ключ шлюза. `AI_GUARD_MODEL` переопределяет
 * только имя модели — обычно ради модели подешевле.
 */
export function resolveGuardLanguageModel() {
  const override = environmentValue("AI_GUARD_MODEL");
  const status = getAIModelStatus();
  if (status.provider === "openai") {
    const model = override ? directModelId(override) : status.model;
    return createOpenAI({ apiKey: directOpenAIKey().value })(model);
  }
  return override ? gatewayModelId(override) : status.model;
}

/** Имя модели проверки для журнала: объект модели в аудит не положишь. */
export function guardModelName(): string {
  const override = environmentValue("AI_GUARD_MODEL");
  const status = getAIModelStatus();
  if (!override) return status.model;
  return status.provider === "openai" ? directModelId(override) : gatewayModelId(override);
}
