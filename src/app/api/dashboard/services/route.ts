import { NextResponse, type NextRequest } from "next/server"
import { serviceInputSchema } from "../_schemas"
import { listDashboardServices, saveDashboardService } from "@/lib/dashboard-catalog"
import { requireSession } from "@/lib/auth/guard"

export async function GET(request: Request) {
  const { denied } = await requireSession(request)
  if (denied) return denied

  return NextResponse.json(await listDashboardServices())
}

export async function POST(request: NextRequest) {
  const { denied } = await requireSession(request)
  if (denied) return denied

  const parsed = serviceInputSchema.safeParse(await request.json())
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Проверьте поля услуги: название, цену и длительность." },
      { status: 400 }
    )
  }

  const created = await saveDashboardService(parsed.data)
  return NextResponse.json(created, { status: 201 })
}
