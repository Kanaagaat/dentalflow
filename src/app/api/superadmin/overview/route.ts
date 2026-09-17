import { NextResponse } from "next/server"
import { ZodError } from "zod"
import { requirePlatformOwner } from "@/lib/auth/platform"
import { getPlatformOverview, platformMonthFromRequest } from "@/lib/platform/service"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

export async function GET(request: Request) {
  const { denied } = await requirePlatformOwner(request)
  if (denied) return denied

  try {
    const month = platformMonthFromRequest(new URL(request.url).searchParams.get("month"))
    return NextResponse.json(await getPlatformOverview(month), {
      headers: { "cache-control": "private, no-store" },
    })
  } catch (error) {
    if (error instanceof ZodError) {
      return NextResponse.json({ error: "Некорректный месяц отчёта." }, { status: 400 })
    }
    console.error("[superadmin] не удалось собрать обзор", {
      message: error instanceof Error ? error.message : String(error),
    })
    return NextResponse.json({ error: "Не удалось загрузить внутренний отчёт." }, { status: 500 })
  }
}
