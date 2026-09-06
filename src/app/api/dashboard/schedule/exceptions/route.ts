import { NextResponse, type NextRequest } from "next/server"
import { exceptionInputSchema } from "../../_schemas"
import { addException } from "../../_store"
import { syncDashboardException } from "@/lib/dashboard-sync"

export async function POST(request: NextRequest) {
  const parsed = exceptionInputSchema.safeParse(await request.json())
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

  const created = addException({
    ...parsed.data,
    range: type === "day_off" ? null : range,
  })
  syncDashboardException(created)
  return NextResponse.json(created, { status: 201 })
}
