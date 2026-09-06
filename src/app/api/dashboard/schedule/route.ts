import { NextResponse, type NextRequest } from "next/server"
import { availabilityRulesSchema } from "../_schemas"
import { getSchedule, updateScheduleRules } from "../_store"
import { syncDashboardExceptions, syncDashboardSchedule } from "@/lib/dashboard-sync"

export async function GET() {
  const schedule = getSchedule()
  syncDashboardSchedule(schedule.rules)
  syncDashboardExceptions(schedule.exceptions)
  return NextResponse.json(schedule)
}

export async function PUT(request: NextRequest) {
  const parsed = availabilityRulesSchema.safeParse(await request.json())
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

  const schedule = updateScheduleRules(parsed.data.rules)
  syncDashboardSchedule(schedule.rules)
  return NextResponse.json(schedule)
}
