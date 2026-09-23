import { NextResponse, type NextRequest } from "next/server"
import { agentSettingsSchema } from "../_schemas"
import { getDashboardSettings, saveDashboardSettings } from "@/lib/dashboard-catalog"
import { requireSession } from "@/lib/auth/guard"

export async function GET(request: Request) {
  const { user, denied } = await requireSession(request)
  if (denied) return denied

  return NextResponse.json(await getDashboardSettings(user.clinicId))
}

export async function PUT(request: NextRequest) {
  const { user, denied } = await requireSession(request)
  if (denied) return denied

  const parsed = agentSettingsSchema.safeParse(await request.json().catch(() => null))
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Заполните приветствие и экстренный текст." },
      { status: 400 }
    )
  }

  return NextResponse.json(await saveDashboardSettings(user.clinicId, parsed.data))
}
