import { NextResponse } from "next/server"
import { getDashboardConversation } from "@/lib/dashboard-view"
import { requireSession } from "@/lib/auth/guard"

export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const { user, denied } = await requireSession(request)
  if (denied) return denied

  const { id } = await params
  const conversation = await getDashboardConversation(user.clinicId, id)
  if (!conversation) {
    return NextResponse.json({ error: "Диалог не найден." }, { status: 404 })
  }

  return NextResponse.json(conversation)
}
