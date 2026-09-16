export type OveragePolicy = "soft_limit" | "per_reply" | "hard_limit"

export type UsagePeriodKind = "current_month" | "previous_month" | "custom"

export type WhatsAppCategory =
  | "service"
  | "utility"
  | "marketing"
  | "authentication"
  | "unknown"

export type WhatsAppDeliveryStatus = "sent" | "delivered" | "read" | "failed"

export interface BillingSettings {
  clinicId: string
  planName: string
  /** Целое количество тиынов. Денежные вычисления не используют float. */
  subscriptionKztMinor: number
  includedAgentReplies: number
  overagePolicy: OveragePolicy
}

export interface ProviderRateCard {
  id: string
  provider: "meta_whatsapp"
  category: Exclude<WhatsAppCategory, "unknown">
  currency: string
  /** Цена одной доставки в миллионных долях исходной валюты. */
  unitPriceMicros: number
  freeUnitsMonthly: number
  market: string | null
  effectiveFrom: string
  effectiveTo: string | null
}

export interface ExchangeRate {
  id: string
  baseCurrency: string
  quoteCurrency: "KZT"
  /** Количество KZT за единицу валюты, умноженное на 1 000 000. */
  rateMicros: number
  effectiveFrom: string
  effectiveTo: string | null
  source: string
}

export interface WhatsAppOutboundMessage {
  clinicId: string
  wamid: string
  phoneNumberId: string
  localMessageId: string | null
  conversationId: string | null
  categoryHint: WhatsAppCategory
  sentAt: string
}

export interface WhatsAppUsageEvent {
  id: string
  clinicId: string
  wamid: string
  phoneNumberId: string
  status: WhatsAppDeliveryStatus
  category: WhatsAppCategory
  billable: boolean | null
  occurredAt: string
  rateCardId: string | null
  sourceCurrency: string | null
  originalAmountMicros: number | null
  exchangeRateId: string | null
  exchangeRateMicros: number | null
  /** Зафиксированная сумма в тиынах. null означает, что данных для расчёта нет. */
  amountKztMinor: number | null
  calculatedAt: string | null
}

export interface UsagePeriod {
  kind: UsagePeriodKind
  label: string
  from: string
  to: string
  start: string
  endExclusive: string
  timezone: string
  isCurrentMonth: boolean
  isClosed: boolean
}

export interface UsageNotice {
  code:
    | "soft_limit_exhausted"
    | "approaching_limit"
    | "whatsapp_disabled"
    | "data_delayed"
    | "unknown_pricing"
    | "forecast_pending"
  tone: "info" | "warning" | "danger"
  message: string
}

export interface UsageResponse {
  period: UsagePeriod
  asOf: string
  dataFreshness: {
    status: "fresh" | "delayed" | "no_data"
    label: string
  }
  plan: {
    name: string
    subscriptionKzt: number
    includedAgentReplies: number
    usedAgentReplies: number
    remainingAgentReplies: number
    usagePercent: number
    limitStatus: "within_limit" | "approaching_limit" | "exhausted"
    overagePolicy: OveragePolicy
  }
  costs: {
    subscriptionKzt: number
    whatsappActualKzt: number
    whatsappForecastKzt: number | null
    expectedTotalKzt: number | null
    isEstimate: true
    forecastMethod: string
  }
  activity: {
    incomingMessages: number
    agentReplies: number
    staffReplies: number
    handledWithoutStaffPercent: number | null
  }
  agentValue: {
    appointmentsCreated: number
    afterHoursReplies: number | null
    handledWithoutStaffPercent: number | null
    averageFirstResponseSeconds: number | null
  }
  whatsapp: {
    connected: boolean
    delivered: number
    failed: number
    categories: Array<{
      category: WhatsAppCategory | "failed"
      delivered: number
      amountKzt: number | null
      hasUnknownPricing: boolean
    }>
    lastUpdatedAt: string | null
  }
  daily: Array<{
    date: string
    agentReplies: number
    whatsappDelivered: number
    whatsappCostKzt: number
  }>
  notices: UsageNotice[]
}
