import { NextResponse, type NextRequest } from "next/server"
import { serviceInputSchema } from "../../_schemas"
import { updateService } from "../../_store"
import { syncDashboardService } from "@/lib/dashboard-sync"

export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params
  const parsed = serviceInputSchema.partial().safeParse(await request.json())
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Проверьте поля услуги: название, цену и длительность." },
      { status: 400 }
    )
  }

  const updated = updateService(id, parsed.data)
  if (!updated) {
    return NextResponse.json({ error: "Услуга не найдена." }, { status: 404 })
  }

  syncDashboardService(updated)
  return NextResponse.json(updated)
}
