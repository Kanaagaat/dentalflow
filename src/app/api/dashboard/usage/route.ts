import { NextResponse } from "next/server"
import { ZodError } from "zod"
import { requireSession } from "@/lib/auth/guard"
import { getUsageDashboard, usageQueryFromRequest } from "@/lib/usage/service"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

export async function GET(request: Request) {
  const { user, denied } = await requireSession(request)
  if (denied) return denied

  try {
    // clinic_id намеренно не читается из URL: единственный источник tenant id —
    // проверенная серверная сессия.
    const result = await getUsageDashboard(
      user.clinicId,
      usageQueryFromRequest(request),
    )
    return NextResponse.json(result, {
      headers: { "cache-control": "private, no-store" },
    })
  } catch (error) {
    if (error instanceof ZodError || (error instanceof Error && /дат|период/i.test(error.message))) {
      return NextResponse.json(
        { error: error instanceof Error ? error.message : "Некорректный период." },
        { status: 400 },
      )
    }
    console.error("[dashboard-usage] не удалось собрать usage", {
      clinicId: user.clinicId,
      message: error instanceof Error ? error.message : String(error),
    })
    return NextResponse.json(
      { error: "Не удалось собрать данные использования." },
      { status: 500 },
    )
  }
}
