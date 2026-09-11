import { NextResponse } from "next/server"
import { dentalRepository } from "@/lib/data/repository"
import { DEMO_CLINIC_ID } from "@/lib/data/seed"
import { mapCoreConversation } from "@/lib/dashboard-view"

export async function POST(
  _request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params
  const existing = dentalRepository.getConversation(DEMO_CLINIC_ID, id)
  if (!existing) {
    return NextResponse.json({ error: "Диалог не найден." }, { status: 404 })
  }
  return NextResponse.json(
    mapCoreConversation(dentalRepository.releaseConversation(DEMO_CLINIC_ID, id))
  )
}
