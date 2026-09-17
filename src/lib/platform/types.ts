export type PlatformWabaStatus = "active" | "paused" | "not_connected"
export type PlatformAlertCode =
  | "approaching_limit"
  | "limit_exhausted"
  | "whatsapp_paused"
  | "delivery_failures"
  | "data_delayed"

export interface PlatformClinicRow {
  clinicId: string
  clinicName: string
  timezone: string
  planName: string
  subscriptionKzt: number
  includedAgentReplies: number
  agentReplies: number
  usagePercent: number
  limitStatus: "within_limit" | "approaching_limit" | "exhausted"
  whatsappStatus: PlatformWabaStatus
  deliveredWhatsApp: number
  failedWhatsApp: number
  whatsappCostKzt: number
  aiTokens: number
  aiCostKzt: number | null
  lastActivityAt: string | null
}

export interface PlatformAlert {
  code: PlatformAlertCode
  clinicId: string
  clinicName: string
  tone: "warning" | "danger"
  title: string
  description: string
}

export interface PlatformOverviewResponse {
  asOf: string
  period: {
    month: string
    label: string
    method: "календарный месяц в timezone каждой клиники"
  }
  dataSource: "database" | "unavailable"
  summary: {
    clinics: number
    configuredMrrKzt: number
    agentReplies: number
    aiTokens: number
    aiCostKzt: number | null
    whatsappCostKzt: number
    operatingProfitKzt: null
    marginPercent: null
  }
  clinics: PlatformClinicRow[]
  alerts: PlatformAlert[]
  notices: string[]
}
