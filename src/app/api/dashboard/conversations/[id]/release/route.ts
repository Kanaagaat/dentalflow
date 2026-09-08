import { NextResponse } from "next/server"
import { dentalRepository } from "@/lib/data/repository"
import { PRIMARY_CLINIC_ID } from "@/lib/data/clinic"
import { mapCoreConversation } from "@/lib/dashboard-view"
import { requireSession } from "@/lib/auth/guard"

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const { denied } = await requireSession(request)
  if (denied) return denied

  const { id } = await params
  const existing = await dentalRepository.getConversation(PRIMARY_CLINIC_ID, id)
  if (!existing) {
    return NextResponse.json({ error: "Диалог не найден." }, { status: 404 })
  }
  return NextResponse.json(
    mapCoreConversation(await dentalRepository.releaseConversation(PRIMARY_CLINIC_ID, id))
  )
}
