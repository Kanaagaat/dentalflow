import { z } from "zod"
import { hasDatabase, query } from "@/lib/db/client"
import { planUsage } from "@/lib/usage/calculations"
import type {
  PlatformAlert,
  PlatformClinicRow,
  PlatformOverviewResponse,
  PlatformWabaStatus,
} from "@/lib/platform/types"

const monthSchema = z.string().regex(/^\d{4}-(?:0[1-9]|1[0-2])$/)

interface OverviewRow {
  clinic_id: string
  clinic_name: string
  timezone: string
  plan_name: string | null
  subscription_kzt_minor: string | null
  included_agent_replies: number | null
  agent_replies: string
  delivered_whatsapp: string
  failed_whatsapp: string
  whatsapp_cost_minor: string
  ai_tokens: string
  active_channels: string
  channels: string
  last_activity_at: Date | null
}

function asSafeNumber(value: string | number | null, field: string): number {
  const parsed = Number(value ?? 0)
  if (!Number.isSafeInteger(parsed) || parsed < 0) {
    throw new Error(`Некорректное агрегированное значение ${field}.`)
  }
  return parsed
}

function formatMonth(month: string): string {
  return new Intl.DateTimeFormat("ru-RU", {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  }).format(new Date(`${month}-01T12:00:00.000Z`))
}

export function platformMonthFromRequest(raw: string | null, now = new Date()): string {
  if (raw) return monthSchema.parse(raw)
  return now.toISOString().slice(0, 7)
}

function wabaStatus(row: OverviewRow): PlatformWabaStatus {
  const channels = asSafeNumber(row.channels, "channels")
  if (!channels) return "not_connected"
  return asSafeNumber(row.active_channels, "active channels") > 0 ? "active" : "paused"
}

function alertsFor(row: PlatformClinicRow, now: Date): PlatformAlert[] {
  const result: PlatformAlert[] = []
  if (row.limitStatus === "exhausted") {
    result.push({
      code: "limit_exhausted",
      clinicId: row.clinicId,
      clinicName: row.clinicName,
      tone: "danger",
      title: "Включённый лимит исчерпан",
      description: "Агент продолжает работу по политике soft limit; проверьте условия тарифа.",
    })
  } else if (row.limitStatus === "approaching_limit") {
    result.push({
      code: "approaching_limit",
      clinicId: row.clinicId,
      clinicName: row.clinicName,
      tone: "warning",
      title: "Клиника приближается к лимиту",
      description: "Использовано 80% или больше включённых ответов агента.",
    })
  }
  if (row.whatsappStatus !== "active") {
    result.push({
      code: "whatsapp_paused",
      clinicId: row.clinicId,
      clinicName: row.clinicName,
      tone: "danger",
      title: row.whatsappStatus === "paused" ? "WhatsApp приостановлен" : "WhatsApp не подключён",
      description: "Статусы доставки и расходы Meta для клиники могут не поступать.",
    })
  }
  const sent = row.deliveredWhatsApp + row.failedWhatsApp
  if (sent >= 5 && row.failedWhatsApp / sent >= 0.2) {
    result.push({
      code: "delivery_failures",
      clinicId: row.clinicId,
      clinicName: row.clinicName,
      tone: "warning",
      title: "Много недоставленных сообщений",
      description: "Не доставлено не менее 20% сообщений со статусом Meta за выбранный период.",
    })
  }
  if (
    row.whatsappStatus === "active" &&
    row.lastActivityAt &&
    now.getTime() - Date.parse(row.lastActivityAt) > 48 * 60 * 60_000
  ) {
    result.push({
      code: "data_delayed",
      clinicId: row.clinicId,
      clinicName: row.clinicName,
      tone: "warning",
      title: "Давно не обновлялись данные",
      description: "Последнее событие для активной клиники поступило больше 48 часов назад.",
    })
  }
  return result
}

/**
 * Глобальный отчёт выполняется только на сервере. Для каждой строки границы
 * календарного месяца считаются в timezone самой клиники; так сутки в Алматы
 * не смешиваются с сутками клиники в другом регионе.
 */
export async function getPlatformOverview(
  month: string,
  now = new Date(),
): Promise<PlatformOverviewResponse> {
  if (!hasDatabase()) {
    return {
      asOf: now.toISOString(),
      period: { month, label: formatMonth(month), method: "календарный месяц в timezone каждой клиники" },
      dataSource: "unavailable",
      summary: {
        clinics: 0,
        configuredMrrKzt: 0,
        agentReplies: 0,
        aiTokens: 0,
        aiCostKzt: null,
        whatsappCostKzt: 0,
        operatingProfitKzt: null,
        marginPercent: null,
      },
      clinics: [],
      alerts: [],
      notices: ["Для внутренней панели требуется PostgreSQL. Локальное in-memory хранилище не является источником платформенной отчётности."],
    }
  }

  const rows = await query<OverviewRow>(
    `with scoped_clinics as (
       select c.id, c.name, c.timezone,
              coalesce(b.plan_name, 'DentalFlow Standard') as plan_name,
              coalesce(b.subscription_kzt_minor, 3990000) as subscription_kzt_minor,
              coalesce(b.included_agent_replies, 1500) as included_agent_replies
         from clinics c
         left join clinic_billing_settings b on b.clinic_id = c.id
     ),
     message_stats as (
       select c.id as clinic_id,
              count(m.id) filter (where m.role = 'agent' and m.message_kind <> 'reminder') as agent_replies,
              max(m.created_at) as last_message_at
         from scoped_clinics c
         left join messages m on m.clinic_id = c.id
          and (m.created_at at time zone c.timezone)::date >= ($1 || '-01')::date
          and (m.created_at at time zone c.timezone)::date < (($1 || '-01')::date + interval '1 month')::date
        group by c.id
     ),
     whatsapp_stats as (
       select c.id as clinic_id,
              count(w.id) filter (where w.status = 'delivered') as delivered_whatsapp,
              count(w.id) filter (where w.status = 'failed') as failed_whatsapp,
              coalesce(sum(w.amount_kzt_minor) filter (where w.status = 'delivered'), 0) as whatsapp_cost_minor,
              max(w.occurred_at) as last_whatsapp_at
         from scoped_clinics c
         left join whatsapp_usage_events w on w.clinic_id = c.id
          and (w.occurred_at at time zone c.timezone)::date >= ($1 || '-01')::date
          and (w.occurred_at at time zone c.timezone)::date < (($1 || '-01')::date + interval '1 month')::date
        group by c.id
     ),
     ai_stats as (
       select c.id as clinic_id, coalesce(sum(a.total_tokens), 0) as ai_tokens
         from scoped_clinics c
         left join ai_usage_events a on a.clinic_id = c.id
          and (a.occurred_at at time zone c.timezone)::date >= ($1 || '-01')::date
          and (a.occurred_at at time zone c.timezone)::date < (($1 || '-01')::date + interval '1 month')::date
        group by c.id
     ),
     channel_stats as (
       select c.id as clinic_id,
              count(ch.phone_number_id) as channels,
              count(ch.phone_number_id) filter (where ch.status = 'active') as active_channels
         from scoped_clinics c
         left join whatsapp_channels ch on ch.clinic_id = c.id
        group by c.id
     )
     select c.id as clinic_id, c.name as clinic_name, c.timezone, c.plan_name,
            c.subscription_kzt_minor::text, c.included_agent_replies,
            coalesce(ms.agent_replies, 0)::text as agent_replies,
            coalesce(ws.delivered_whatsapp, 0)::text as delivered_whatsapp,
            coalesce(ws.failed_whatsapp, 0)::text as failed_whatsapp,
            coalesce(ws.whatsapp_cost_minor, 0)::text as whatsapp_cost_minor,
            coalesce(ai.ai_tokens, 0)::text as ai_tokens,
            coalesce(cs.active_channels, 0)::text as active_channels,
            coalesce(cs.channels, 0)::text as channels,
            greatest(ms.last_message_at, ws.last_whatsapp_at) as last_activity_at
       from scoped_clinics c
       left join message_stats ms on ms.clinic_id = c.id
       left join whatsapp_stats ws on ws.clinic_id = c.id
       left join ai_stats ai on ai.clinic_id = c.id
       left join channel_stats cs on cs.clinic_id = c.id
      order by c.name`,
    [month],
  )

  const clinics: PlatformClinicRow[] = rows.map((row) => {
    const agentReplies = asSafeNumber(row.agent_replies, "agent replies")
    const includedAgentReplies = row.included_agent_replies ?? 1_500
    const plan = planUsage({ used: agentReplies, included: includedAgentReplies, policy: "soft_limit" })
    return {
      clinicId: row.clinic_id,
      clinicName: row.clinic_name,
      timezone: row.timezone,
      planName: row.plan_name ?? "DentalFlow Standard",
      subscriptionKzt: Math.round(asSafeNumber(row.subscription_kzt_minor, "subscription") / 100),
      includedAgentReplies,
      agentReplies,
      usagePercent: plan.usagePercent,
      limitStatus: plan.limitStatus,
      whatsappStatus: wabaStatus(row),
      deliveredWhatsApp: asSafeNumber(row.delivered_whatsapp, "delivered WhatsApp"),
      failedWhatsApp: asSafeNumber(row.failed_whatsapp, "failed WhatsApp"),
      whatsappCostKzt: Math.round(asSafeNumber(row.whatsapp_cost_minor, "WhatsApp costs") / 100),
      aiTokens: asSafeNumber(row.ai_tokens, "AI tokens"),
      aiCostKzt: null,
      lastActivityAt: row.last_activity_at?.toISOString() ?? null,
    }
  })
  const configuredMrrKzt = clinics.reduce((sum, clinic) => sum + clinic.subscriptionKzt, 0)
  const alerts = clinics.flatMap((clinic) => alertsFor(clinic, now))

  return {
    asOf: now.toISOString(),
    period: { month, label: formatMonth(month), method: "календарный месяц в timezone каждой клиники" },
    dataSource: "database",
    summary: {
      clinics: clinics.length,
      configuredMrrKzt,
      agentReplies: clinics.reduce((sum, clinic) => sum + clinic.agentReplies, 0),
      aiTokens: clinics.reduce((sum, clinic) => sum + clinic.aiTokens, 0),
      aiCostKzt: null,
      whatsappCostKzt: clinics.reduce((sum, clinic) => sum + clinic.whatsappCostKzt, 0),
      operatingProfitKzt: null,
      marginPercent: null,
    },
    clinics,
    alerts,
    notices: [
      "Выручка — MRR по настроенным тарифам, а не подтверждение платежа.",
      "Стоимость AI и операционная прибыль появятся после настройки версионированных ставок и инфраструктурных расходов.",
      "Расходы Meta показаны для контроля: их оплачивают клиники, поэтому они не вычитаются из прибыли DentalFlow.",
    ],
  }
}
