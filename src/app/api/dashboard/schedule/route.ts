import { NextResponse, type NextRequest } from "next/server"
import { availabilityRulesSchema } from "../_schemas"
import { getDashboardSchedule, saveDashboardSchedule } from "@/lib/dashboard-catalog"
import { requireSession } from "@/lib/auth/guard"

export async function GET(request: Request) {
  const { user, denied } = await requireSession(request)
  if (denied) return denied

  return NextResponse.json(await getDashboardSchedule(user.clinicId))
}

export async function PUT(request: NextRequest) {
  const { user, denied } = await requireSession(request)
  if (denied) return denied

  const parsed = availabilityRulesSchema.safeParse(await request.json().catch(() => null))
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Проверьте рабочие интервалы: время указывается в формате 09:00." },
      { status: 400 }
    )
  }

  const invalid = parsed.data.rules.find((rule) =>
    [...rule.intervals, ...rule.breaks].some((range) => range.start >= range.end)
  )
  if (invalid) {
    return NextResponse.json(
      { error: "Время начала должно быть раньше времени окончания." },
      { status: 400 }
    )
  }

  return NextResponse.json(await saveDashboardSchedule(user.clinicId, parsed.data.rules))
}
