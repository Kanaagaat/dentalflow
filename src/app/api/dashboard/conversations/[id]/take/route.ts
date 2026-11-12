import { NextResponse } from "next/server"
import { dentalRepository } from "@/lib/data/repository"
import { mapCoreConversation } from "@/lib/dashboard-view"
import { requireSession } from "@/lib/auth/guard"
import { notifyHandover, withHandoverNotice } from "@/lib/whatsapp/handover-notice"

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const { user, denied } = await requireSession(request)
  if (denied) return denied

  const { id } = await params
  const existing = await dentalRepository.getConversation(user.clinicId, id)
  if (!existing) {
    return NextResponse.json({ error: "Диалог не найден." }, { status: 404 })
  }
  const taken = await dentalRepository.takeConversation(user.clinicId, id)
  // Повторное нажатие ничего не переключает — и пациенту второй раз не пишем.
  const notice =
    existing.status === "human_active"
      ? null
      : await notifyHandover({
          clinicId: user.clinicId,
          conversation: existing,
          target: "staff",
        })
  return NextResponse.json(mapCoreConversation(withHandoverNotice(taken, notice)))
}
