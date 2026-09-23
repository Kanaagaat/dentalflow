import { NextResponse, type NextRequest } from "next/server"
import { staffInputSchema } from "../_schemas"
import { listDashboardStaff, saveDashboardStaff } from "@/lib/dashboard-staff"
import { requireSession } from "@/lib/auth/guard"

export async function GET(request: Request) {
  const { user, denied } = await requireSession(request)
  if (denied) return denied

  return NextResponse.json(await listDashboardStaff(user.clinicId))
}

export async function POST(request: NextRequest) {
  const { user, denied } = await requireSession(request)
  if (denied) return denied

  const parsed = staffInputSchema.safeParse(await request.json().catch(() => null))
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Проверьте имя сотрудника, услуги и рабочие часы." },
      { status: 400 }
    )
  }

  const invalid = parsed.data.schedule.find((rule) =>
    [...rule.intervals, ...rule.breaks].some((range) => range.start >= range.end)
  )
  if (invalid) {
    return NextResponse.json(
      { error: "Время начала должно быть раньше времени окончания." },
      { status: 400 }
    )
  }

  const created = await saveDashboardStaff(user.clinicId, parsed.data)
  return NextResponse.json(created, { status: 201 })
}
