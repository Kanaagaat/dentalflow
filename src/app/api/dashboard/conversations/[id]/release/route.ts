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
  // Сначала статус, потом сообщение: ответ пациента на «если вопросов больше
  // нет…» должен застать диалог уже у агента, а не у администратора.
  const released = await dentalRepository.releaseConversation(user.clinicId, id)
  const wasWithHuman =
    existing.status === "human_active" || existing.status === "waiting_human"
  const notice = wasWithHuman
    ? await notifyHandover({
        clinicId: user.clinicId,
        conversation: existing,
        target: "agent",
      })
    : null
  return NextResponse.json(mapCoreConversation(withHandoverNotice(released, notice)))
}
