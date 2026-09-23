import { NextResponse, type NextRequest } from "next/server"
import { staffInputSchema } from "../../_schemas"
import {
  deleteDashboardStaff,
  listDashboardStaff,
  saveDashboardStaff,
} from "@/lib/dashboard-staff"
import { requireSession } from "@/lib/auth/guard"

export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { user, denied } = await requireSession(request)
  if (denied) return denied

  const { id } = await params
  const parsed = staffInputSchema.partial().safeParse(await request.json().catch(() => null))
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Проверьте имя сотрудника, услуги и рабочие часы." },
      { status: 400 }
    )
  }

  const existing = (await listDashboardStaff(user.clinicId)).find((item) => item.id === id)
  if (!existing) {
    return NextResponse.json({ error: "Сотрудник не найден." }, { status: 404 })
  }

  // Частичная правка применяется поверх текущего сотрудника: PATCH с одним
  // переключателем не должен стереть его услуги и расписание.
  const updated = await saveDashboardStaff(
    user.clinicId,
    {
      firstName: parsed.data.firstName ?? existing.firstName,
      lastName: parsed.data.lastName ?? existing.lastName,
      specialty: parsed.data.specialty ?? existing.specialty,
      isActive: parsed.data.isActive ?? existing.isActive,
      scheduleMode: parsed.data.scheduleMode ?? existing.scheduleMode,
      schedule: parsed.data.schedule ?? existing.schedule,
      services: parsed.data.services ?? existing.services,
    },
    id
  )
  return NextResponse.json(updated)
}

export async function DELETE(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const { user, denied } = await requireSession(request)
  if (denied) return denied

  const { id } = await params
  const removed = await deleteDashboardStaff(user.clinicId, id)
  return removed
    ? new NextResponse(null, { status: 204 })
    : NextResponse.json({ error: "Сотрудник не найден." }, { status: 404 })
}
