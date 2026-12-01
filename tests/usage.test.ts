import assert from "node:assert/strict"
import { beforeEach, test } from "node:test"
import { GET as usageRoute } from "@/app/api/dashboard/usage/route"
import { resetMemoryStore } from "@/lib/data/memory-repository"
import { PRIMARY_CLINIC_ID } from "@/lib/data/clinic"
import {
  averageFirstResponseSeconds,
  forecastMetaMinor,
  handledWithoutStaffPercent,
  planUsage,
  selectEffectiveRate,
} from "@/lib/usage/calculations"
import { resolveUsagePeriod } from "@/lib/usage/period"
import {
  getBillingSettings,
  listUsageEvents,
  recordWhatsappStatusEvent,
  registerOutboundWhatsApp,
  resetUsageMemoryStore,
  setMemoryBillingSettings,
  setMemoryRateCards,
} from "@/lib/usage/repository"
import { getUsageDashboard } from "@/lib/usage/service"
import type { ProviderRateCard } from "@/lib/usage/types"
import { extractStatusEvents } from "@/lib/whatsapp/meta"
import { demoClinicData, installDemoClinic, signedInCookie } from "./fixtures"

beforeEach(() => {
  installDemoClinic()
})

test("текущий месяц считается в timezone клиники, а не timezone сервера", () => {
  const period = resolveUsagePeriod(
    { period: "current_month" },
    "Asia/Almaty",
    new Date("2026-09-16T12:00:00.000Z"),
  )
  assert.equal(period.from, "2026-09-01")
  assert.equal(period.to, "2026-09-30")
  assert.equal(period.start, "2026-08-31T19:00:00.000Z")
  assert.equal(period.endExclusive, "2026-09-30T19:00:00.000Z")
})

test("прогноз использует фактический темп и целочисленное округление", () => {
  assert.equal(
    forecastMetaMinor({
      actualMetaMinor: 100_000,
      elapsedMilliseconds: 10 * 86_400_000,
      daysInMonth: 30,
      fullDaysElapsed: 10,
    }),
    300_000,
  )
})

test("прогноз отсутствует до трёх полных дней", () => {
  assert.equal(
    forecastMetaMinor({
      actualMetaMinor: 20_000,
      elapsedMilliseconds: 2.5 * 86_400_000,
      daysInMonth: 30,
      fullDaysElapsed: 2,
    }),
    null,
  )
})

test("закрытый прошлый период показывает факт без прогноза", async () => {
  const result = await getUsageDashboard(
    PRIMARY_CLINIC_ID,
    { period: "previous_month" },
    new Date("2026-09-16T12:00:00.000Z"),
  )
  assert.equal(result.costs.whatsappForecastKzt, result.costs.whatsappActualKzt)
  assert.match(result.costs.forecastMethod, /показан факт/i)
})

test("soft limit после 1500 не выключает агента и не создаёт автоматическую доплату", () => {
  const result = planUsage({ used: 1_501, included: 1_500, policy: "soft_limit" })
  assert.equal(result.limitStatus, "exhausted")
  assert.equal(result.remaining, 0)
  assert.equal(result.continuesWorking, true)
})

test("формулы автоматизации и первого ответа считаются по диалогам", () => {
  assert.equal(
    handledWithoutStaffPercent([
      { hasPatientMessage: true, hasStaffReply: false },
      { hasPatientMessage: true, hasStaffReply: true },
      { hasPatientMessage: false, hasStaffReply: false },
    ]),
    50,
  )
  assert.equal(
    averageFirstResponseSeconds([
      { firstPatientAt: 1_000, firstAgentAt: 11_000 },
      { firstPatientAt: 20_000, firstAgentAt: 40_000 },
      { firstPatientAt: 50_000, firstAgentAt: null },
    ]),
    15,
  )
})

test("напоминание не считается ответом агента и не искажает время первого ответа", async () => {
  const data = demoClinicData()
  const conversation = data.conversations[0]!
  data.conversations = [conversation]
  conversation.messages = [
    {
      id: "usage-patient",
      clinicId: PRIMARY_CLINIC_ID,
      conversationId: conversation.id,
      role: "patient",
      body: "Вопрос",
      createdAt: "2026-09-10T05:00:00.000Z",
    },
    {
      id: "usage-reminder",
      clinicId: PRIMARY_CLINIC_ID,
      conversationId: conversation.id,
      role: "agent",
      kind: "reminder",
      body: "Напоминание",
      createdAt: "2026-09-10T05:00:05.000Z",
    },
    {
      id: "usage-agent",
      clinicId: PRIMARY_CLINIC_ID,
      conversationId: conversation.id,
      role: "agent",
      body: "Ответ",
      createdAt: "2026-09-10T05:00:20.000Z",
    },
  ]
  resetMemoryStore(data)
  const result = await getUsageDashboard(
    PRIMARY_CLINIC_ID,
    { period: "current_month" },
    new Date("2026-09-16T12:00:00.000Z"),
  )
  assert.equal(result.plan.usedAgentReplies, 1)
  assert.equal(result.agentValue.averageFirstResponseSeconds, 20)
})

test("webhook statuses разбирает delivered и failed без пациентских данных", () => {
  const events = extractStatusEvents({
    entry: [{
      changes: [{
        value: {
          metadata: { phone_number_id: "phone-1" },
          contacts: [{ profile: { name: "Имя пациента" } }],
          statuses: [
            {
              id: "wamid.delivered",
              status: "delivered",
              timestamp: "1790812800",
              pricing: { billable: true, pricing_model: "CBP", category: "utility" },
            },
            {
              id: "wamid.failed",
              status: "failed",
              timestamp: "1790812801",
              errors: [{ code: 131026 }],
            },
          ],
        },
      }],
    }],
  })
  assert.equal(events.length, 2)
  assert.equal(events[0]?.status, "delivered")
  assert.equal(events[1]?.status, "failed")
  assert.ok(!JSON.stringify(events).includes("Имя пациента"))
})

test("повтор delivered webhook не увеличивает usage", async () => {
  await registerOutboundWhatsApp({
    clinicId: PRIMARY_CLINIC_ID,
    wamid: "wamid.once",
    phoneNumberId: "phone-1",
    localMessageId: null,
    conversationId: null,
    categoryHint: "utility",
    sentAt: "2026-10-05T10:00:00.000Z",
  })
  const input = {
    clinicId: PRIMARY_CLINIC_ID,
    wamid: "wamid.once",
    phoneNumberId: "phone-1",
    status: "delivered" as const,
    category: "utility" as const,
    billable: true,
    occurredAt: "2026-10-05T10:01:00.000Z",
    metadata: {},
  }
  assert.equal((await recordWhatsappStatusEvent(input)).inserted, true)
  assert.equal((await recordWhatsappStatusEvent(input)).inserted, false)
  const events = await listUsageEvents(
    PRIMARY_CLINIC_ID,
    "2026-10-01T00:00:00.000Z",
    "2026-11-01T00:00:00.000Z",
  )
  assert.equal(events.filter((event) => event.status === "delivered").length, 1)
  assert.ok((events[0]?.amountKztMinor ?? 0) > 0)
})

test("failed status сохраняется отдельно и не создаёт расход", async () => {
  await registerOutboundWhatsApp({
    clinicId: PRIMARY_CLINIC_ID,
    wamid: "wamid.failed-event",
    phoneNumberId: "phone-1",
    localMessageId: null,
    conversationId: null,
    categoryHint: "marketing",
    sentAt: "2026-10-05T10:00:00.000Z",
  })
  const result = await recordWhatsappStatusEvent({
    clinicId: PRIMARY_CLINIC_ID,
    wamid: "wamid.failed-event",
    phoneNumberId: "phone-1",
    status: "failed",
    category: "unknown",
    billable: null,
    occurredAt: "2026-10-05T10:01:00.000Z",
    metadata: { errorCode: 131026 },
  })
  assert.equal(result.inserted, true)
  assert.equal(result.event?.status, "failed")
  assert.equal(result.event?.amountKztMinor, null)
})

test("версия тарифа выбирается по effectiveFrom", () => {
  const base = {
    provider: "meta_whatsapp" as const,
    category: "utility" as const,
    currency: "USD",
    freeUnitsMonthly: 0,
    market: "KZ",
    effectiveTo: null,
  }
  const rates: ProviderRateCard[] = [
    { ...base, id: "old", unitPriceMicros: 10_000, effectiveFrom: "2026-01-01T00:00:00.000Z" },
    { ...base, id: "new", unitPriceMicros: 20_000, effectiveFrom: "2026-06-01T00:00:00.000Z" },
  ]
  assert.equal(selectEffectiveRate(rates, "utility", "2026-05-31T23:59:59.000Z")?.id, "old")
  assert.equal(selectEffectiveRate(rates, "utility", "2026-06-01T00:00:00.000Z")?.id, "new")
})

test("delivery event одной клиники не использует outbound другой клиники", async () => {
  const data = demoClinicData()
  data.clinics.push({ ...data.clinics[0]!, id: "clinic_other", name: "Другая клиника" })
  resetMemoryStore(data)
  await registerOutboundWhatsApp({
    clinicId: PRIMARY_CLINIC_ID,
    wamid: "wamid.shared",
    phoneNumberId: "phone-main",
    localMessageId: null,
    conversationId: null,
    categoryHint: "marketing",
    sentAt: "2026-10-05T10:00:00.000Z",
  })
  const recorded = await recordWhatsappStatusEvent({
    clinicId: "clinic_other",
    wamid: "wamid.shared",
    phoneNumberId: "phone-other",
    status: "delivered",
    category: "marketing",
    billable: true,
    occurredAt: "2026-10-05T10:01:00.000Z",
    metadata: {},
  })
  assert.equal(recorded.event?.amountKztMinor, null)
  assert.equal(
    (await listUsageEvents(PRIMARY_CLINIC_ID, "2026-10-01T00:00:00Z", "2026-11-01T00:00:00Z")).length,
    0,
  )
})

test("API берёт clinic_id только из сессии и не возвращает внутреннюю себестоимость", async () => {
  const data = demoClinicData()
  const otherId = "clinic_usage_other"
  data.clinics.push({ ...data.clinics[0]!, id: otherId, name: "Usage Other" })
  data.availability.push(
    ...data.availability.map((item) => ({ ...item, id: `${item.id}_other`, clinicId: otherId })),
  )
  data.agentSettings.push({ ...data.agentSettings[0]!, clinicId: otherId })
  data.conversations.push({
    id: "other-conversation",
    clinicId: otherId,
    patientName: "Другой пациент",
    phoneMasked: "+7 ***",
    status: "agent_active",
    intent: "Тест",
    unreadCount: 0,
    handoffReason: null,
    lastMessageAt: new Date().toISOString(),
    messages: [{
      id: "other-agent-message",
      clinicId: otherId,
      conversationId: "other-conversation",
      role: "agent",
      body: "Ответ",
      createdAt: new Date().toISOString(),
    }],
  })
  resetMemoryStore(data)
  resetUsageMemoryStore()
  setMemoryBillingSettings({
    clinicId: otherId,
    planName: "Tenant plan",
    subscriptionKztMinor: 1_000_000,
    includedAgentReplies: 99,
    overagePolicy: "soft_limit",
  })
  const cookie = await signedInCookie(otherId)
  const response = await usageRoute(
    new Request(
      `https://example.test/api/dashboard/usage?period=current_month&clinic_id=${PRIMARY_CLINIC_ID}`,
      { headers: { cookie } },
    ),
  )
  assert.equal(response.status, 200)
  const body = await response.json()
  assert.equal(body.plan.name, "Tenant plan")
  assert.equal(body.plan.includedAgentReplies, 99)
  assert.equal(body.plan.usedAgentReplies, 1)
  const serialized = JSON.stringify(body)
  assert.doesNotMatch(serialized, /openai|tokens?|margin|марджин|model/i)
  assert.ok(!serialized.includes("Другой пациент"))
})

test("API отклоняет обратный диапазон дат", async () => {
  const cookie = await signedInCookie()
  const response = await usageRoute(
    new Request(
      "https://example.test/api/dashboard/usage?period=custom&from=2026-09-20&to=2026-09-10",
      { headers: { cookie } },
    ),
  )
  assert.equal(response.status, 400)
})

test("исчерпанный tenant limit возвращает точное сообщение soft limit", async (context) => {
  // The forecast needs at least three complete days in the clinic’s month.
  context.mock.timers.enable({ apis: ["Date"], now: new Date("2026-09-16T12:00:00.000Z") })
  installDemoClinic()
  setMemoryBillingSettings({
    clinicId: PRIMARY_CLINIC_ID,
    planName: "Мягкий лимит",
    subscriptionKztMinor: 3_990_000,
    includedAgentReplies: 1,
    overagePolicy: "soft_limit",
  })
  const result = await getUsageDashboard(
    PRIMARY_CLINIC_ID,
    { period: "current_month" },
    new Date(),
  )
  assert.equal(result.plan.limitStatus, "exhausted")
  assert.ok(
    result.notices.some((notice) =>
      notice.message.includes("Агент продолжает работу, дополнительные условия согласуются отдельно"),
    ),
  )
  assert.equal(result.costs.expectedTotalKzt, 39_900)
})

test("empty и partial data возвращают null для ненадёжных показателей", async () => {
  const data = demoClinicData()
  data.conversations = []
  data.appointments = []
  resetMemoryStore(data)
  resetUsageMemoryStore()
  const empty = await getUsageDashboard(
    PRIMARY_CLINIC_ID,
    { period: "current_month" },
    new Date("2026-09-02T12:00:00.000Z"),
  )
  assert.equal(empty.activity.incomingMessages, 0)
  assert.equal(empty.activity.handledWithoutStaffPercent, null)
  assert.equal(empty.agentValue.averageFirstResponseSeconds, null)
  assert.equal(empty.costs.whatsappForecastKzt, null)
})
