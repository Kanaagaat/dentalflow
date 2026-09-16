import { randomUUID } from "node:crypto"
import type { PoolClient } from "pg"
import { dentalRepository } from "@/lib/data/repository"
import { hasDatabase, query, queryOne, transaction } from "@/lib/db/client"
import {
  selectEffectiveExchangeRate,
  selectEffectiveRate,
  sourceMicrosToKztMinor,
} from "@/lib/usage/calculations"
import { localDateAt, localMidnightUtc, addLocalDays } from "@/lib/usage/period"
import type {
  BillingSettings,
  ExchangeRate,
  ProviderRateCard,
  WhatsAppCategory,
  WhatsAppDeliveryStatus,
  WhatsAppOutboundMessage,
  WhatsAppUsageEvent,
} from "@/lib/usage/types"

const DEFAULT_BILLING: Omit<BillingSettings, "clinicId"> = {
  planName: "DentalFlow Standard",
  subscriptionKztMinor: 3_990_000,
  includedAgentReplies: 1_500,
  overagePolicy: "soft_limit",
}

/**
 * Серверные seed-значения соответствуют версии тарифа, а не React-коду.
 * До effectiveFrom событие останется с unknown pricing вместо ложной суммы.
 */
const SEEDED_RATES: ProviderRateCard[] = [
  ["service", 18_000, 1_000],
  ["utility", 18_000, 0],
  ["authentication", 18_000, 0],
  ["marketing", 60_400, 0],
].map(([category, unitPriceMicros, freeUnitsMonthly]) => ({
  id: `meta-kz-2026-10-${category}`,
  provider: "meta_whatsapp" as const,
  category: category as ProviderRateCard["category"],
  currency: "USD",
  unitPriceMicros: unitPriceMicros as number,
  freeUnitsMonthly: freeUnitsMonthly as number,
  market: "KZ",
  effectiveFrom: "2026-10-01T00:00:00.000Z",
  effectiveTo: null,
}))

const SEEDED_EXCHANGE_RATES: ExchangeRate[] = [
  {
    id: "usd-kzt-nbrk-2026-09-16",
    baseCurrency: "USD",
    quoteCurrency: "KZT",
    rateMicros: 447_880_000,
    effectiveFrom: "2026-09-16T00:00:00.000Z",
    effectiveTo: null,
    source: "НБРК, версионированная серверная настройка",
  },
]

interface MemoryUsageState {
  billing: BillingSettings[]
  rateCards: ProviderRateCard[]
  exchangeRates: ExchangeRate[]
  outbound: WhatsAppOutboundMessage[]
  events: WhatsAppUsageEvent[]
}

declare global {
  var dentalFlowUsageStore: MemoryUsageState | undefined
}

function newMemoryState(): MemoryUsageState {
  return {
    billing: [],
    rateCards: SEEDED_RATES.map((item) => ({ ...item })),
    exchangeRates: SEEDED_EXCHANGE_RATES.map((item) => ({ ...item })),
    outbound: [],
    events: [],
  }
}

function memoryState(): MemoryUsageState {
  globalThis.dentalFlowUsageStore ??= newMemoryState()
  return globalThis.dentalFlowUsageStore
}

export function resetUsageMemoryStore(
  patch: Partial<MemoryUsageState> = {},
): MemoryUsageState {
  globalThis.dentalFlowUsageStore = { ...newMemoryState(), ...patch }
  return globalThis.dentalFlowUsageStore
}

interface BillingRow {
  clinic_id: string
  plan_name: string
  subscription_kzt_minor: string
  included_agent_replies: number
  overage_policy: BillingSettings["overagePolicy"]
}

interface RateRow {
  id: string
  provider: "meta_whatsapp"
  category: ProviderRateCard["category"]
  currency: string
  unit_price_micros: string
  free_units_monthly: number
  market: string | null
  effective_from: Date
  effective_to: Date | null
}

interface ExchangeRateRow {
  id: string
  base_currency: string
  quote_currency: "KZT"
  rate_micros: string
  effective_from: Date
  effective_to: Date | null
  source: string
}

interface EventRow {
  id: string
  clinic_id: string
  wamid: string
  phone_number_id: string
  status: WhatsAppDeliveryStatus
  category: WhatsAppCategory
  billable: boolean | null
  occurred_at: Date
  rate_card_id: string | null
  source_currency: string | null
  original_amount_micros: string | null
  exchange_rate_id: string | null
  exchange_rate_micros: string | null
  amount_kzt_minor: string | null
  calculated_at: Date | null
}

function safeInteger(value: string | number | null, field: string): number | null {
  if (value === null) return null
  const parsed = Number(value)
  if (!Number.isSafeInteger(parsed)) throw new Error(`${field} выходит за безопасный диапазон`)
  return parsed
}

function toBilling(row: BillingRow): BillingSettings {
  return {
    clinicId: row.clinic_id,
    planName: row.plan_name,
    subscriptionKztMinor: safeInteger(row.subscription_kzt_minor, "subscription") ?? 0,
    includedAgentReplies: row.included_agent_replies,
    overagePolicy: row.overage_policy,
  }
}

function toRate(row: RateRow): ProviderRateCard {
  return {
    id: row.id,
    provider: row.provider,
    category: row.category,
    currency: row.currency,
    unitPriceMicros: safeInteger(row.unit_price_micros, "unit price") ?? 0,
    freeUnitsMonthly: row.free_units_monthly,
    market: row.market,
    effectiveFrom: row.effective_from.toISOString(),
    effectiveTo: row.effective_to?.toISOString() ?? null,
  }
}

function toExchangeRate(row: ExchangeRateRow): ExchangeRate {
  return {
    id: row.id,
    baseCurrency: row.base_currency,
    quoteCurrency: row.quote_currency,
    rateMicros: safeInteger(row.rate_micros, "exchange rate") ?? 0,
    effectiveFrom: row.effective_from.toISOString(),
    effectiveTo: row.effective_to?.toISOString() ?? null,
    source: row.source,
  }
}

function toEvent(row: EventRow): WhatsAppUsageEvent {
  return {
    id: row.id,
    clinicId: row.clinic_id,
    wamid: row.wamid,
    phoneNumberId: row.phone_number_id,
    status: row.status,
    category: row.category,
    billable: row.billable,
    occurredAt: row.occurred_at.toISOString(),
    rateCardId: row.rate_card_id,
    sourceCurrency: row.source_currency,
    originalAmountMicros: safeInteger(row.original_amount_micros, "original amount"),
    exchangeRateId: row.exchange_rate_id,
    exchangeRateMicros: safeInteger(row.exchange_rate_micros, "event exchange rate"),
    amountKztMinor: safeInteger(row.amount_kzt_minor, "KZT amount"),
    calculatedAt: row.calculated_at?.toISOString() ?? null,
  }
}

export async function getBillingSettings(clinicId: string): Promise<BillingSettings> {
  if (!hasDatabase()) {
    const state = memoryState()
    let settings = state.billing.find((item) => item.clinicId === clinicId)
    if (!settings) {
      settings = { clinicId, ...DEFAULT_BILLING }
      state.billing.push(settings)
    }
    return { ...settings }
  }

  const row = await queryOne<BillingRow>(
    `insert into clinic_billing_settings
       (clinic_id, plan_name, subscription_kzt_minor, included_agent_replies, overage_policy)
     values ($1, $2, $3, $4, $5)
     on conflict (clinic_id) do update set clinic_id = excluded.clinic_id
     returning clinic_id, plan_name, subscription_kzt_minor::text,
               included_agent_replies, overage_policy`,
    [
      clinicId,
      DEFAULT_BILLING.planName,
      DEFAULT_BILLING.subscriptionKztMinor,
      DEFAULT_BILLING.includedAgentReplies,
      DEFAULT_BILLING.overagePolicy,
    ],
  )
  if (!row) throw new Error("Не удалось прочитать настройки тарифа")
  return toBilling(row)
}

export function setMemoryBillingSettings(settings: BillingSettings): void {
  const state = memoryState()
  state.billing = state.billing.filter((item) => item.clinicId !== settings.clinicId)
  state.billing.push({ ...settings })
}

export async function listUsageEvents(
  clinicId: string,
  start: string,
  endExclusive: string,
): Promise<WhatsAppUsageEvent[]> {
  if (!hasDatabase()) {
    return memoryState().events
      .filter(
        (event) =>
          event.clinicId === clinicId &&
          event.occurredAt >= start &&
          event.occurredAt < endExclusive,
      )
      .map((event) => ({ ...event }))
  }
  const rows = await query<EventRow>(
    `select id, clinic_id, wamid, phone_number_id, status, category, billable,
            occurred_at, rate_card_id, source_currency,
            original_amount_micros::text, exchange_rate_id,
            exchange_rate_micros::text, amount_kzt_minor::text, calculated_at
       from whatsapp_usage_events
      where clinic_id = $1 and occurred_at >= $2 and occurred_at < $3
      order by occurred_at, id`,
    [clinicId, start, endExclusive],
  )
  return rows.map(toEvent)
}

export async function registerOutboundWhatsApp(input: WhatsAppOutboundMessage): Promise<void> {
  if (!input.wamid.trim()) return
  if (!hasDatabase()) {
    const state = memoryState()
    const existing = state.outbound.find(
      (item) => item.clinicId === input.clinicId && item.wamid === input.wamid,
    )
    if (!existing) state.outbound.push({ ...input })
    return
  }
  await query(
    `insert into whatsapp_outbound_messages
       (clinic_id, wamid, phone_number_id, local_message_id, category_hint, sent_at)
     values ($1, $2, $3, $4, $5, $6)
     on conflict (clinic_id, wamid) do nothing`,
    [
      input.clinicId,
      input.wamid,
      input.phoneNumberId,
      input.localMessageId,
      input.categoryHint,
      input.sentAt,
    ],
  )
}

export interface IncomingStatusEvent {
  clinicId: string
  wamid: string
  phoneNumberId: string
  status: WhatsAppDeliveryStatus
  category: WhatsAppCategory
  billable: boolean | null
  occurredAt: string
  metadata: Record<string, string | number | boolean | null>
}

function normalizeCategory(
  category: WhatsAppCategory,
  hint: WhatsAppCategory | undefined,
): WhatsAppCategory {
  return category === "unknown" ? hint ?? "unknown" : category
}

async function ratesFromDatabase(client: PoolClient): Promise<{
  rates: ProviderRateCard[]
  exchangeRates: ExchangeRate[]
}> {
  const [rateResult, exchangeResult] = await Promise.all([
    client.query<RateRow>(
      `select id, provider, category, currency, unit_price_micros::text,
              free_units_monthly, market, effective_from, effective_to
         from provider_rate_cards where provider = 'meta_whatsapp'`,
    ),
    client.query<ExchangeRateRow>(
      `select id, base_currency, quote_currency, rate_micros::text,
              effective_from, effective_to, source
         from exchange_rates where quote_currency = 'KZT'`,
    ),
  ])
  return {
    rates: rateResult.rows.map(toRate),
    exchangeRates: exchangeResult.rows.map(toExchangeRate),
  }
}

function calculatedAmounts(input: {
  status: WhatsAppDeliveryStatus
  category: WhatsAppCategory
  billable: boolean | null
  occurredAt: string
  rates: ProviderRateCard[]
  exchangeRates: ExchangeRate[]
  freeUnitsUsed: number
}) {
  if (input.status !== "delivered" || input.billable === false) {
    return {
      rate: null,
      exchangeRate: null,
      originalAmountMicros: input.status === "delivered" ? 0 : null,
      amountKztMinor: input.status === "delivered" ? 0 : null,
    }
  }
  const rate = selectEffectiveRate(input.rates, input.category, input.occurredAt)
  if (!rate) {
    return { rate: null, exchangeRate: null, originalAmountMicros: null, amountKztMinor: null }
  }
  const exchangeRate = selectEffectiveExchangeRate(
    input.exchangeRates,
    rate.currency,
    input.occurredAt,
  )
  if (!exchangeRate) {
    return { rate, exchangeRate: null, originalAmountMicros: null, amountKztMinor: null }
  }
  const isFree = input.freeUnitsUsed < rate.freeUnitsMonthly
  const originalAmountMicros = isFree ? 0 : rate.unitPriceMicros
  return {
    rate,
    exchangeRate,
    originalAmountMicros,
    amountKztMinor: sourceMicrosToKztMinor(originalAmountMicros, exchangeRate.rateMicros),
  }
}

async function updateMemoryMessage(
  outbound: WhatsAppOutboundMessage | undefined,
  status: WhatsAppDeliveryStatus,
): Promise<void> {
  if (!outbound?.localMessageId || !outbound.conversationId) return
  await dentalRepository.setMessageDelivery(
    outbound.clinicId,
    outbound.conversationId,
    outbound.localMessageId,
    { status, error: status === "failed" ? "Meta сообщила об ошибке доставки." : null },
  )
}

/**
 * Идемпотентная точка записи delivery status. Один WAMID может получить каждое
 * состояние только один раз; стоимость фиксируется только первым delivered.
 */
export async function recordWhatsappStatusEvent(
  input: IncomingStatusEvent,
): Promise<{ inserted: boolean; event: WhatsAppUsageEvent | null }> {
  if (!hasDatabase()) {
    const state = memoryState()
    const duplicate = state.events.find(
      (event) =>
        event.clinicId === input.clinicId &&
        event.wamid === input.wamid &&
        event.status === input.status,
    )
    if (duplicate) return { inserted: false, event: { ...duplicate } }
    const outbound = state.outbound.find(
      (item) => item.clinicId === input.clinicId && item.wamid === input.wamid,
    )
    const category = normalizeCategory(input.category, outbound?.categoryHint)
    const clinic = await dentalRepository.getClinic(input.clinicId)
    const localMonth = localDateAt(new Date(input.occurredAt), clinic.timezone).slice(0, 7)
    const freeUnitsUsed = state.events.filter(
      (event) =>
        event.clinicId === input.clinicId &&
        event.phoneNumberId === input.phoneNumberId &&
        event.category === category &&
        event.status === "delivered" &&
        localDateAt(new Date(event.occurredAt), clinic.timezone).startsWith(localMonth),
    ).length
    const amount = outbound
      ? calculatedAmounts({
          status: input.status,
          category,
          billable: input.billable,
          occurredAt: input.occurredAt,
          rates: state.rateCards,
          exchangeRates: state.exchangeRates,
          freeUnitsUsed,
        })
      : { rate: null, exchangeRate: null, originalAmountMicros: null, amountKztMinor: null }
    const event: WhatsAppUsageEvent = {
      id: randomUUID(),
      clinicId: input.clinicId,
      wamid: input.wamid,
      phoneNumberId: input.phoneNumberId,
      status: input.status,
      category,
      billable: input.billable,
      occurredAt: input.occurredAt,
      rateCardId: amount.rate?.id ?? null,
      sourceCurrency: amount.rate?.currency ?? null,
      originalAmountMicros: amount.originalAmountMicros,
      exchangeRateId: amount.exchangeRate?.id ?? null,
      exchangeRateMicros: amount.exchangeRate?.rateMicros ?? null,
      amountKztMinor: amount.amountKztMinor,
      calculatedAt: amount.amountKztMinor === null ? null : new Date().toISOString(),
    }
    state.events.push(event)
    await updateMemoryMessage(outbound, input.status)
    return { inserted: true, event: { ...event } }
  }

  return transaction(async (client) => {
    await client.query("select pg_advisory_xact_lock(hashtext($1))", [
      `${input.clinicId}:${input.wamid}`,
    ])
    const existing = await client.query<EventRow>(
      `select id, clinic_id, wamid, phone_number_id, status, category, billable,
              occurred_at, rate_card_id, source_currency,
              original_amount_micros::text, exchange_rate_id,
              exchange_rate_micros::text, amount_kzt_minor::text, calculated_at
         from whatsapp_usage_events
        where clinic_id = $1 and wamid = $2 and status = $3 limit 1`,
      [input.clinicId, input.wamid, input.status],
    )
    if (existing.rows[0]) return { inserted: false, event: toEvent(existing.rows[0]) }

    const outboundResult = await client.query<{
      local_message_id: string | null
      category_hint: WhatsAppCategory
      phone_number_id: string
    }>(
      `select local_message_id, category_hint, phone_number_id
         from whatsapp_outbound_messages
        where clinic_id = $1 and wamid = $2`,
      [input.clinicId, input.wamid],
    )
    const outbound = outboundResult.rows[0]
    const category = normalizeCategory(input.category, outbound?.category_hint)
    const clinicResult = await client.query<{ timezone: string }>(
      "select timezone from clinics where id = $1",
      [input.clinicId],
    )
    const timezone = clinicResult.rows[0]?.timezone ?? "UTC"
    const localDay = localDateAt(new Date(input.occurredAt), timezone)
    const monthStart = `${localDay.slice(0, 7)}-01`
    let monthEnd = addLocalDays(monthStart, 32)
    monthEnd = `${monthEnd.slice(0, 7)}-01`
    const countResult = await client.query<{ count: string }>(
      `select count(*)::text as count
         from whatsapp_usage_events
        where clinic_id = $1 and phone_number_id = $2 and category = $3
          and status = 'delivered' and occurred_at >= $4 and occurred_at < $5`,
      [
        input.clinicId,
        input.phoneNumberId,
        category,
        localMidnightUtc(monthStart, timezone).toISOString(),
        localMidnightUtc(monthEnd, timezone).toISOString(),
      ],
    )
    const { rates, exchangeRates } = await ratesFromDatabase(client)
    const amount = outbound
      ? calculatedAmounts({
          status: input.status,
          category,
          billable: input.billable,
          occurredAt: input.occurredAt,
          rates,
          exchangeRates,
          freeUnitsUsed: Number(countResult.rows[0]?.count ?? 0),
        })
      : { rate: null, exchangeRate: null, originalAmountMicros: null, amountKztMinor: null }

    const inserted = await client.query<EventRow>(
      `insert into whatsapp_usage_events
         (id, clinic_id, wamid, phone_number_id, status, category, billable,
          occurred_at, rate_card_id, source_currency, original_amount_micros,
          exchange_rate_id, exchange_rate_micros, amount_kzt_minor, calculated_at,
          metadata)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14,
               case when $14::bigint is null then null else now() end, $15::jsonb)
       returning id, clinic_id, wamid, phone_number_id, status, category, billable,
                 occurred_at, rate_card_id, source_currency,
                 original_amount_micros::text, exchange_rate_id,
                 exchange_rate_micros::text, amount_kzt_minor::text, calculated_at`,
      [
        randomUUID(),
        input.clinicId,
        input.wamid,
        input.phoneNumberId,
        input.status,
        category,
        input.billable,
        input.occurredAt,
        amount.rate?.id ?? null,
        amount.rate?.currency ?? null,
        amount.originalAmountMicros,
        amount.exchangeRate?.id ?? null,
        amount.exchangeRate?.rateMicros ?? null,
        amount.amountKztMinor,
        JSON.stringify(input.metadata),
      ],
    )

    if (outbound?.local_message_id) {
      await client.query(
        `update messages
            set delivery_status = case
              when delivery_status = 'read' then 'read'
              when delivery_status = 'delivered' and $3 in ('sent', 'failed') then 'delivered'
              else $3
            end,
                delivery_error = case when $3 = 'failed'
                  then 'Meta сообщила об ошибке доставки.' else null end
          where clinic_id = $1 and id = $2`,
        [input.clinicId, outbound.local_message_id, input.status],
      )
    }
    return { inserted: true, event: inserted.rows[0] ? toEvent(inserted.rows[0]) : null }
  })
}

export function setMemoryRateCards(
  rateCards: ProviderRateCard[],
  exchangeRates: ExchangeRate[] = SEEDED_EXCHANGE_RATES,
): void {
  const state = memoryState()
  state.rateCards = rateCards.map((item) => ({ ...item }))
  state.exchangeRates = exchangeRates.map((item) => ({ ...item }))
}
