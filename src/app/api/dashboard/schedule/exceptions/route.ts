import { NextResponse, type NextRequest } from "next/server"
import { exceptionInputSchema } from "../../_schemas"
import { saveDashboardException } from "@/lib/dashboard-catalog"
import { requireSession } from "@/lib/auth/guard"

export async function POST(request: NextRequest) {
  const { user, denied } = await requireSession(request)
  if (denied) return denied

  const parsed = exceptionInputSchema.safeParse(await request.json().catch(() => null))
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Укажите дату и тип исключения." },
      { status: 400 }
    )
  }

  const { type, range } = parsed.data
  if (type !== "day_off" && !range) {
    return NextResponse.json(
      { error: "Для блокировки и дополнительных часов укажите интервал времени." },
      { status: 400 }
    )
  }
  if (range && range.start >= range.end) {
    return NextResponse.json(
      { error: "Время начала должно быть раньше времени окончания." },
      { status: 400 }
    )
  }

  const created = await saveDashboardException(user.clinicId, {
    ...parsed.data,
    range: type === "day_off" ? null : range,
  })
  return NextResponse.json(created, { status: 201 })
}
