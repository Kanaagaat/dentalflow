import { randomUUID } from "node:crypto"
import { hasDatabase, query } from "@/lib/db/client"

export type AIUsageProvider = "openai" | "vercel_gateway"

export interface AIUsageInput {
  clinicId: string
  provider: AIUsageProvider
  model: string
  inputTokens?: number | null
  outputTokens?: number | null
  reasoningTokens?: number | null
  cachedInputTokens?: number | null
  totalTokens?: number | null
  occurredAt?: string
}

export interface AIUsageEvent extends Required<Omit<AIUsageInput, "occurredAt">> {
  id: string
  occurredAt: string
}

declare global {
  var dentalFlowAIUsageEvents: AIUsageEvent[] | undefined
}

function numberOf(value: number | null | undefined): number {
  if (!Number.isFinite(value) || (value ?? 0) < 0) return 0
  return Math.trunc(value ?? 0)
}

function memoryEvents(): AIUsageEvent[] {
  globalThis.dentalFlowAIUsageEvents ??= []
  return globalThis.dentalFlowAIUsageEvents
}

/**
 * Регистрирует только метаданные завершённого обращения к модели. Ошибки
 * телеметрии не должны превращать уже готовый ответ пациенту в сбой.
 */
export async function recordAIUsage(input: AIUsageInput): Promise<void> {
  const event: AIUsageEvent = {
    id: `ai_${randomUUID()}`,
    clinicId: input.clinicId,
    provider: input.provider,
    model: input.model,
    inputTokens: numberOf(input.inputTokens),
    outputTokens: numberOf(input.outputTokens),
    reasoningTokens: numberOf(input.reasoningTokens),
    cachedInputTokens: numberOf(input.cachedInputTokens),
    totalTokens: numberOf(input.totalTokens),
    occurredAt: input.occurredAt ?? new Date().toISOString(),
  }

  if (!hasDatabase()) {
    memoryEvents().push(event)
    return
  }

  await query(
    `insert into ai_usage_events
       (id, clinic_id, provider, model, input_tokens, output_tokens,
        reasoning_tokens, cached_input_tokens, total_tokens, occurred_at)
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
    [
      event.id,
      event.clinicId,
      event.provider,
      event.model,
      event.inputTokens,
      event.outputTokens,
      event.reasoningTokens,
      event.cachedInputTokens,
      event.totalTokens,
      event.occurredAt,
    ],
  )
}

export function listMemoryAIUsageEvents(): readonly AIUsageEvent[] {
  return memoryEvents()
}

export function resetMemoryAIUsageEvents(): void {
  globalThis.dentalFlowAIUsageEvents = []
}
