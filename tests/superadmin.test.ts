import assert from "node:assert/strict"
import { beforeEach, test } from "node:test"
import { GET as overviewRoute } from "@/app/api/superadmin/overview/route"
import { POST as createClinicRoute } from "@/app/api/superadmin/clinics/route"
import { authStore } from "@/lib/auth/store"
import {
  grantMemoryPlatformOwner,
  resetMemoryPlatformOwners,
} from "@/lib/auth/platform"
import { resetMemoryAIUsageEvents, recordAIUsage, listMemoryAIUsageEvents } from "@/lib/platform/ai-usage"
import { getPlatformOverview, platformMonthFromRequest } from "@/lib/platform/service"
import { createPlatformClinicSchema } from "@/lib/platform/provisioning"
import { installDemoClinic, signedInCookie } from "./fixtures"

beforeEach(() => {
  installDemoClinic()
  resetMemoryPlatformOwners()
  resetMemoryAIUsageEvents()
})

test("внутренний API требует сессию и не считает clinic owner platform owner", async () => {
  const anonymous = await overviewRoute(new Request("https://example.test/api/superadmin/overview"))
  assert.equal(anonymous.status, 401)

  const ownerCookie = await signedInCookie()
  const owner = await overviewRoute(new Request("https://example.test/api/superadmin/overview", {
    headers: { cookie: ownerCookie },
  }))
  assert.equal(owner.status, 403)

  const createAttempt = await createClinicRoute(new Request("https://example.test/api/superadmin/clinics", {
    method: "POST",
    headers: { cookie: ownerCookie, "content-type": "application/json" },
    body: JSON.stringify({}),
  }))
  assert.equal(createAttempt.status, 403)
})

test("создание клиники валидирует owner и необязательное подключение WhatsApp", () => {
  const parsed = createPlatformClinicSchema.parse({
    clinic: { name: "Новая клиника", phone: "", address: "", timezone: "Asia/Almaty" },
    owner: { login: "new-owner", password: "SecurePass123" },
    whatsapp: null,
  })
  assert.equal(parsed.whatsapp, null)
  assert.throws(() => createPlatformClinicSchema.parse({
    ...parsed,
    clinic: { ...parsed.clinic, timezone: "Mars/Olympus" },
  }))
})

test("platform_owner получает агрегат без текстов пациентов и произвольного clinic_id", async () => {
  const cookie = await signedInCookie()
  const user = await authStore().findUserByEmail("owner@dentalflow.test")
  assert.ok(user)
  grantMemoryPlatformOwner(user.id)

  const response = await overviewRoute(new Request(
    "https://example.test/api/superadmin/overview?month=2026-09&clinic_id=clinic_other",
    { headers: { cookie } },
  ))
  assert.equal(response.status, 200)
  const data = await response.json()
  assert.equal(data.dataSource, "unavailable")
  assert.ok(!JSON.stringify(data).includes("Алия К."))
  assert.ok(!JSON.stringify(data).includes("clinic_other"))
})

test("месяц отчёта валидируется и по умолчанию берётся из текущей даты", () => {
  assert.equal(platformMonthFromRequest(null, new Date("2026-09-16T00:00:00.000Z")), "2026-09")
  assert.equal(platformMonthFromRequest("2026-02"), "2026-02")
  assert.throws(() => platformMonthFromRequest("2026-13"))
})

test("AI usage хранит только агрегат токенов без сообщений", async () => {
  await recordAIUsage({
    clinicId: "clinic_main",
    provider: "openai",
    model: "gpt-test",
    inputTokens: 12,
    outputTokens: 8,
    reasoningTokens: 2,
    cachedInputTokens: 3,
    totalTokens: 20,
  })
  const event = listMemoryAIUsageEvents()[0]
  assert.equal(event?.totalTokens, 20)
  assert.ok(!Object.hasOwn(event ?? {}, "message"))
  const report = await getPlatformOverview("2026-09")
  assert.equal(report.summary.operatingProfitKzt, null)
  assert.equal(report.summary.marginPercent, null)
})
