import { NextResponse, type NextRequest } from "next/server"
import { agentSettingsSchema } from "../_schemas"
import { getAgentSettings, updateAgentSettings } from "../_store"
import { syncDashboardSettings } from "@/lib/dashboard-sync"

export async function GET() {
  return NextResponse.json(getAgentSettings())
}

export async function PUT(request: NextRequest) {
  const parsed = agentSettingsSchema.safeParse(await request.json())
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Заполните приветствие и экстренный текст." },
      { status: 400 }
    )
  }

  const settings = updateAgentSettings(parsed.data)
  syncDashboardSettings(settings)
  return NextResponse.json(settings)
}
