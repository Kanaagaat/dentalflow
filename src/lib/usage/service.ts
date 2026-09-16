import { dentalRepository } from "@/lib/data/repository"
import type { AvailabilityException, AvailabilityRule, Message } from "@/lib/domain-types"
import { listChannels, primaryChannel } from "@/lib/whatsapp/channels"
import {
  averageFirstResponseSeconds,
  forecastMetaMinor,
  handledWithoutStaffPercent,
  kztMinorToKzt,
  planUsage,
} from "@/lib/usage/calculations"
import {
  addLocalDays,
  daysInLocalMonth,
  localDateAt,
  resolveUsagePeriod,
  usagePeriodQuerySchema,
  zonedParts,
} from "@/lib/usage/period"
import { getBillingSettings, listUsageEvents } from "@/lib/usage/repository"
import type {
  UsageNotice,
  UsageResponse,
  WhatsAppCategory,
} from "@/lib/usage/types"

const DAY_MS = 86_400_000
const FRESHNESS_DELAY_MS = 24 * 60 * 60_000

function inPeriod(timestamp: string, start: number, endExclusive: number): boolean {
  const value = Date.parse(timestamp)
  return Number.isFinite(value) && value >= start && value < endExclusive
}

function minutes(value: string | null): number | null {
  if (!value) return null
  const [hour, minute] = value.split(":").map(Number)
  return hour * 60 + minute
}

function isOutsideWorkingHours(
  timestamp: string,
  timezone: string,
  rules: AvailabilityRule[],
  exceptions: AvailabilityException[],
): boolean | null {
  if (rules.length === 0) return null
  const date = new Date(timestamp)
  const local = zonedParts(date, timezone)
  const localDate = localDateAt(date, timezone)
  const minute = local.hour * 60 + local.minute
  const exception = exceptions.find(
    (item) => item.startDate <= localDate && item.endDate >= localDate,
  )
  if (exception?.type === "vacation" || exception?.type === "day_off") return true
  if (exception?.type === "time_block") {
    const start = minutes(exception.startTime ?? null)
    const end = minutes(exception.endTime ?? null)
    if (start !== null && end !== null && minute >= start && minute < end) return true
  }
  if (exception?.type === "extra_hours") {
    const start = minutes(exception.startTime ?? null)
    const end = minutes(exception.endTime ?? null)
    if (start !== null && end !== null && minute >= start && minute < end) return false
  }

  // День недели считаем из локальной календарной даты, а не из timezone сервера.
  const weekday = new Date(Date.UTC(local.year, local.month - 1, local.day)).getUTCDay()
  const rule = rules.find((item) => item.dayOfWeek === weekday)
  if (!rule || !rule.enabled) return true
  const start = minutes(rule.startTime)
  const end = minutes(rule.endTime)
  const breakStart = minutes(rule.breakStart)
  const breakEnd = minutes(rule.breakEnd)
  if (start === null || end === null) return null
  if (minute < start || minute >= end) return true
  return breakStart !== null && breakEnd !== null && minute >= breakStart && minute < breakEnd
}

function dailyDates(from: string, to: string): string[] {
  const result: string[] = []
  for (let date = from; date <= to; date = addLocalDays(date, 1)) result.push(date)
  return result
}

function statusNotice(
  limitStatus: UsageResponse["plan"]["limitStatus"],
  overagePolicy: UsageResponse["plan"]["overagePolicy"],
): UsageNotice | null {
  if (limitStatus === "exhausted") {
    return {
      code: "soft_limit_exhausted",
      tone: "warning",
      message:
        overagePolicy === "soft_limit"
          ? "Включённый лимит исчерпан. Агент продолжает работу, дополнительные условия согласуются отдельно."
          : "Включённый лимит исчерпан. Условия дальнейшей работы определяются настройкой тарифа.",
    }
  }
  if (limitStatus === "approaching_limit") {
    return {
      code: "approaching_limit",
      tone: "warning",
      message: "Использовано 80% или больше включённых ответов.",
    }
  }
  return null
}

/**
 * «Ответ агента» — одна уникальная сохранённая строка messages с role=agent и
 * kind не reminder, созданная внутри периода. Повтор webhook не создаёт новую
 * строку благодаря внешнему id входящего сообщения, а delivery-события этот
 * счётчик не меняют. Черновик учитывается: генерация состоялась и использовала
 * включённый ответ; автоматическое напоминание — нет.
 */
export async function getUsageDashboard(
  clinicId: string,
  rawQuery: unknown,
  now = new Date(),
): Promise<UsageResponse> {
  const parsed = usagePeriodQuerySchema.parse(rawQuery)
  const clinic = await dentalRepository.getClinic(clinicId)
  const period = resolveUsagePeriod(parsed, clinic.timezone, now)
  const start = Date.parse(period.start)
  const endExclusive = Date.parse(period.endExclusive)

  const [billing, conversations, appointments, availability, exceptions, events, channel, channels] =
    await Promise.all([
      getBillingSettings(clinicId),
      dentalRepository.listConversations(clinicId),
      dentalRepository.listAppointments(clinicId),
      dentalRepository.listAvailability(clinicId),
      dentalRepository.listAvailabilityExceptions(clinicId),
      listUsageEvents(clinicId, period.start, period.endExclusive),
      primaryChannel(clinicId),
      listChannels(clinicId),
    ])
  const whatsappConnected = channels.length > 0
    ? channels.some((item) => item.status === "active")
    : Boolean(channel)

  const messages = conversations.flatMap((conversation) =>
    conversation.messages
      .filter((message) => inPeriod(message.createdAt, start, endExclusive))
      .map((message) => ({ ...message, conversationId: conversation.id })),
  )
  const incomingMessages = messages.filter((message) => message.role === "patient").length
  const agentMessages = messages.filter(
    (message) => message.role === "agent" && message.kind !== "reminder",
  )
  const staffReplies = messages.filter((message) => message.role === "staff").length

  const conversationActivity = conversations.map((conversation) => {
    const periodMessages = conversation.messages.filter((message) =>
      inPeriod(message.createdAt, start, endExclusive),
    )
    const firstPatient = periodMessages.find((message) => message.role === "patient")
    const firstPatientAt = firstPatient ? Date.parse(firstPatient.createdAt) : null
    const firstAgent = firstPatientAt === null
        ? undefined
        : periodMessages.find(
          (message) =>
            message.role === "agent" &&
            message.kind !== "reminder" &&
            Date.parse(message.createdAt) >= firstPatientAt,
        )
    return {
      hasPatientMessage: Boolean(firstPatient),
      hasStaffReply: periodMessages.some((message) => message.role === "staff"),
      firstPatientAt,
      firstAgentAt: firstAgent ? Date.parse(firstAgent.createdAt) : null,
    }
  })
  const withoutStaff = handledWithoutStaffPercent(conversationActivity)
  const averageResponse = averageFirstResponseSeconds(conversationActivity)

  const afterHoursFlags = agentMessages.map((message) =>
    isOutsideWorkingHours(message.createdAt, clinic.timezone, availability, exceptions),
  )
  const afterHoursReplies = afterHoursFlags.some((value) => value === null)
    ? null
    : afterHoursFlags.filter(Boolean).length

  const appointmentsCreated = appointments.filter(
    (appointment) =>
      appointment.source === "whatsapp" &&
      inPeriod(appointment.createdAt, start, endExclusive),
  ).length

  const deliveredEvents = events.filter((event) => event.status === "delivered")
  const failedEvents = events.filter((event) => event.status === "failed")
  const whatsappActualMinor = deliveredEvents.reduce(
    (sum, event) => sum + (event.amountKztMinor ?? 0),
    0,
  )
  const unknownPricing = deliveredEvents.some((event) => event.amountKztMinor === null)
  const categories: WhatsAppCategory[] = [
    "service",
    "utility",
    "marketing",
    "authentication",
    "unknown",
  ]
  const categoryRows: UsageResponse["whatsapp"]["categories"] = categories.map((category) => {
    const matching = deliveredEvents.filter((event) => event.category === category)
    const hasUnknownPricing = matching.some((event) => event.amountKztMinor === null)
    return {
      category,
      delivered: matching.length,
      amountKzt: hasUnknownPricing
        ? null
        : kztMinorToKzt(
            matching.reduce((sum, event) => sum + (event.amountKztMinor ?? 0), 0),
          ),
      hasUnknownPricing,
    }
  })
  categoryRows.push({
    category: "failed",
    delivered: failedEvents.length,
    amountKzt: 0,
    hasUnknownPricing: false,
  })

  const lastUpdatedAt = events
    .map((event) => event.occurredAt)
    .toSorted()
    .at(-1) ?? null
  const isDelayed = Boolean(
    whatsappConnected &&
      period.isCurrentMonth &&
      lastUpdatedAt &&
      now.getTime() - Date.parse(lastUpdatedAt) > FRESHNESS_DELAY_MS,
  )
  const dataFreshness: UsageResponse["dataFreshness"] = lastUpdatedAt === null
    ? { status: "no_data", label: "Статусы доставки пока не поступали" }
    : isDelayed
      ? { status: "delayed", label: "Данные обновляются с задержкой" }
      : { status: "fresh", label: "Данные актуальны" }

  const plan = planUsage({
    used: agentMessages.length,
    included: billing.includedAgentReplies,
    policy: billing.overagePolicy,
  })
  const notices: UsageNotice[] = []
  const limitNotice = statusNotice(plan.limitStatus, billing.overagePolicy)
  if (limitNotice) notices.push(limitNotice)
  if (!whatsappConnected) {
    notices.push({
      code: "whatsapp_disabled",
      tone: "danger",
      message: "WhatsApp отключён. Подключите активный канал, чтобы видеть доставку и расходы.",
    })
  }
  if (isDelayed) {
    notices.push({
      code: "data_delayed",
      tone: "warning",
      message: "Последний статус Meta получен больше суток назад; свежие расходы могут появиться позже.",
    })
  }
  if (unknownPricing) {
    notices.push({
      code: "unknown_pricing",
      tone: "info",
      message: "Для части доставленных сообщений категория или тариф неизвестны, поэтому они не включены в сумму.",
    })
  }

  let whatsappForecastMinor: number | null
  let forecastMethod: string
  if (period.isCurrentMonth) {
    const today = localDateAt(now, clinic.timezone)
    const fullDaysElapsed = Number(today.slice(-2)) - 1
    whatsappForecastMinor = forecastMetaMinor({
      actualMetaMinor: whatsappActualMinor,
      elapsedMilliseconds: now.getTime() - start,
      daysInMonth: daysInLocalMonth(now, clinic.timezone),
      fullDaysElapsed,
    })
    forecastMethod =
      "Средний подтверждённый расход Meta с начала месяца умножается на число дней месяца. Нужны минимум три полных дня данных."
    if (whatsappForecastMinor === null) {
      notices.push({
        code: "forecast_pending",
        tone: "info",
        message: "Прогноз появится после накопления данных.",
      })
    }
  } else {
    whatsappForecastMinor = whatsappActualMinor
    forecastMethod = "Для закрытого или произвольного периода показан факт без прогноза."
  }

  const dates = dailyDates(period.from, period.to)
  const daily = dates.map((date) => {
    const dailyAgent = agentMessages.filter(
      (message) => localDateAt(new Date(message.createdAt), clinic.timezone) === date,
    ).length
    const dailyDelivered = deliveredEvents.filter(
      (event) => localDateAt(new Date(event.occurredAt), clinic.timezone) === date,
    )
    return {
      date,
      agentReplies: dailyAgent,
      whatsappDelivered: dailyDelivered.length,
      whatsappCostKzt: kztMinorToKzt(
        dailyDelivered.reduce((sum, event) => sum + (event.amountKztMinor ?? 0), 0),
      ),
    }
  })

  const subscriptionKzt = kztMinorToKzt(billing.subscriptionKztMinor)
  const whatsappForecastKzt = whatsappForecastMinor === null
    ? null
    : kztMinorToKzt(whatsappForecastMinor)
  return {
    period,
    asOf: now.toISOString(),
    dataFreshness,
    plan: {
      name: billing.planName,
      subscriptionKzt,
      includedAgentReplies: billing.includedAgentReplies,
      usedAgentReplies: agentMessages.length,
      remainingAgentReplies: plan.remaining,
      usagePercent: plan.usagePercent,
      limitStatus: plan.limitStatus,
      overagePolicy: billing.overagePolicy,
    },
    costs: {
      subscriptionKzt,
      whatsappActualKzt: kztMinorToKzt(whatsappActualMinor),
      whatsappForecastKzt,
      expectedTotalKzt:
        whatsappForecastKzt === null ? null : subscriptionKzt + whatsappForecastKzt,
      isEstimate: true,
      forecastMethod,
    },
    activity: {
      incomingMessages,
      agentReplies: agentMessages.length,
      staffReplies,
      handledWithoutStaffPercent: withoutStaff,
    },
    agentValue: {
      appointmentsCreated,
      afterHoursReplies,
      handledWithoutStaffPercent: withoutStaff,
      averageFirstResponseSeconds: averageResponse,
    },
    whatsapp: {
      connected: whatsappConnected,
      delivered: deliveredEvents.length,
      failed: failedEvents.length,
      categories: categoryRows,
      lastUpdatedAt,
    },
    daily,
    notices,
  }
}

export function usageQueryFromRequest(request: Request): unknown {
  const params = new URL(request.url).searchParams
  return {
    period: params.get("period") ?? undefined,
    from: params.get("from") ?? undefined,
    to: params.get("to") ?? undefined,
  }
}
