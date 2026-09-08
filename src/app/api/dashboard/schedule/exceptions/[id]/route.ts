import { NextResponse } from "next/server"
import { deleteDashboardException } from "@/lib/dashboard-catalog"
import { requireSession } from "@/lib/auth/guard"

export async function DELETE(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const { user, denied } = await requireSession(request)
  if (denied) return denied

  const { id } = await params
  if (!(await deleteDashboardException(user.clinicId, id))) {
    return NextResponse.json({ error: "Исключение не найдено." }, { status: 404 })
  }

  return new NextResponse(null, { status: 204 })
}
