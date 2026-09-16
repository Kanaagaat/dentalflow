import type {
  ExchangeRate,
  OveragePolicy,
  ProviderRateCard,
  WhatsAppCategory,
} from "@/lib/usage/types"

export function roundDivide(numerator: bigint, denominator: bigint): bigint {
  if (denominator <= 0n) throw new Error("Делитель должен быть положительным.")
  return (numerator + denominator / 2n) / denominator
}

/** USD micros × KZT-per-USD micros → KZT minor (тиыны), с одним округлением. */
export function sourceMicrosToKztMinor(
  amountMicros: number,
  exchangeRateMicros: number,
): number {
  const rounded = roundDivide(
    BigInt(amountMicros) * BigInt(exchangeRateMicros) * 100n,
    1_000_000_000_000n,
  )
  return Number(rounded)
}

export function kztMinorToKzt(amountMinor: number): number {
  return Number(roundDivide(BigInt(amountMinor), 100n))
}

export function forecastMetaMinor(input: {
  actualMetaMinor: number
  elapsedMilliseconds: number
  daysInMonth: number
  fullDaysElapsed: number
}): number | null {
  if (input.fullDaysElapsed < 3 || input.elapsedMilliseconds <= 0) return null
  const result = roundDivide(
    BigInt(input.actualMetaMinor) * BigInt(input.daysInMonth) * 86_400_000n,
    BigInt(Math.floor(input.elapsedMilliseconds)),
  )
  return Number(result)
}

export function planUsage(input: {
  used: number
  included: number
  policy: OveragePolicy
}) {
  const usagePercent = input.included > 0
    ? Math.round((input.used / input.included) * 100)
    : 100
  return {
    remaining: Math.max(0, input.included - input.used),
    usagePercent,
    limitStatus: (
      input.used >= input.included
        ? "exhausted"
        : usagePercent >= 80
          ? "approaching_limit"
          : "within_limit"
    ) as "within_limit" | "approaching_limit" | "exhausted",
    continuesWorking: input.policy === "soft_limit" || input.used < input.included,
  }
}

export function selectEffectiveRate(
  rates: ProviderRateCard[],
  category: WhatsAppCategory,
  occurredAt: string,
  market = "KZ",
): ProviderRateCard | null {
  if (category === "unknown") return null
  return rates
    .filter(
      (rate) =>
        rate.category === category &&
        (rate.market === null || rate.market === market) &&
        rate.effectiveFrom <= occurredAt &&
        (rate.effectiveTo === null || occurredAt < rate.effectiveTo),
    )
    .toSorted((left, right) => right.effectiveFrom.localeCompare(left.effectiveFrom))[0] ?? null
}

export function selectEffectiveExchangeRate(
  rates: ExchangeRate[],
  currency: string,
  occurredAt: string,
): ExchangeRate | null {
  return rates
    .filter(
      (rate) =>
        rate.baseCurrency === currency &&
        rate.quoteCurrency === "KZT" &&
        rate.effectiveFrom <= occurredAt &&
        (rate.effectiveTo === null || occurredAt < rate.effectiveTo),
    )
    .toSorted((left, right) => right.effectiveFrom.localeCompare(left.effectiveFrom))[0] ?? null
}

export function handledWithoutStaffPercent(
  conversations: Array<{ hasPatientMessage: boolean; hasStaffReply: boolean }>,
): number | null {
  const eligible = conversations.filter((item) => item.hasPatientMessage)
  if (eligible.length === 0) return null
  const withoutStaff = eligible.filter((item) => !item.hasStaffReply).length
  return Math.round((withoutStaff / eligible.length) * 100)
}

export function averageFirstResponseSeconds(
  conversations: Array<{ firstPatientAt: number | null; firstAgentAt: number | null }>,
): number | null {
  const durations = conversations
    .map((item) =>
      item.firstPatientAt !== null &&
      item.firstAgentAt !== null &&
      item.firstAgentAt >= item.firstPatientAt
        ? Math.floor((item.firstAgentAt - item.firstPatientAt) / 1_000)
        : null,
    )
    .filter((value): value is number => value !== null)
  if (durations.length === 0) return null
  return Math.round(durations.reduce((sum, value) => sum + value, 0) / durations.length)
}
