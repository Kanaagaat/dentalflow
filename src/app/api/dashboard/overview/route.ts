import { NextResponse } from "next/server"
import { getDashboardOverview } from "@/lib/dashboard-view"
import { requireSession } from "@/lib/auth/guard"

export async function GET(request: Request) {
  const { user, denied } = await requireSession(request)
  if (denied) return denied

  return NextResponse.json(await getDashboardOverview(user.clinicId))
}
