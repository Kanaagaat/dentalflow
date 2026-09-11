import { NextResponse } from "next/server"
import { getDashboardConversation } from "@/lib/dashboard-view"

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params
  const conversation = getDashboardConversation(id)
  if (!conversation) {
    return NextResponse.json({ error: "Диалог не найден." }, { status: 404 })
  }

  return NextResponse.json(conversation)
}
