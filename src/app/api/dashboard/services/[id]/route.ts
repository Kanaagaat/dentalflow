import { NextResponse, type NextRequest } from "next/server"
import { serviceInputSchema } from "../../_schemas"
import { listDashboardServices, saveDashboardService } from "@/lib/dashboard-catalog"
import { requireSession } from "@/lib/auth/guard"

export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { user, denied } = await requireSession(request)
  if (denied) return denied

  const { id } = await params
  const parsed = serviceInputSchema.partial().safeParse(await request.json().catch(() => null))
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Проверьте поля услуги: название, цену и длительность." },
      { status: 400 }
    )
  }

  const existing = (await listDashboardServices(user.clinicId)).find((item) => item.id === id)
  if (!existing) {
    return NextResponse.json({ error: "Услуга не найдена." }, { status: 404 })
  }

  // Частичная правка применяется поверх текущей услуги: PATCH с одним полем не
  // должен обнулить цену и длительность остальных.
  const updated = await saveDashboardService(
    user.clinicId,
    {
      name: parsed.data.name ?? existing.name,
      description: parsed.data.description ?? existing.description,
      agentNotes: parsed.data.agentNotes ?? existing.agentNotes,
      isActive: parsed.data.isActive ?? existing.isActive,
      price: parsed.data.price ?? existing.price,
      durationMinutes: parsed.data.durationMinutes ?? existing.durationMinutes,
      // null — направление убрали (услугу снова оказывают сами). Через `??`
      // null подменялся старым направлением, и снять его было невозможно.
      referral: "referral" in parsed.data ? (parsed.data.referral ?? null) : existing.referral,
    },
    id
  )
  return NextResponse.json(updated)
}
