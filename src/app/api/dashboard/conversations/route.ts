import { NextResponse, type NextRequest } from "next/server"
import type { ConversationStatus } from "@/lib/types"
import { listDashboardConversations } from "@/lib/dashboard-view"
import { requireSession } from "@/lib/auth/guard"

const STATUSES: ReadonlyArray<ConversationStatus | "all"> = [
  "all",
  "new",
  "agent_active",
  "needs_human",
  "human_active",
  "resolved",
  "lost",
]

export async function GET(request: NextRequest) {
  const { user, denied } = await requireSession(request)
  if (denied) return denied

  const statusParam = request.nextUrl.searchParams.get("status")
  const status = STATUSES.find((item) => item === statusParam) ?? "all"
  const query = request.nextUrl.searchParams.get("q") ?? ""

  return NextResponse.json(await listDashboardConversations(user.clinicId, { status, query }))
}
