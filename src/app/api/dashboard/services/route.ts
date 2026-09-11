import { NextResponse, type NextRequest } from "next/server"
import { serviceInputSchema } from "../_schemas"
import { createService, listServices } from "../_store"
import { syncDashboardService } from "@/lib/dashboard-sync"

export async function GET() {
  return NextResponse.json(listServices())
}

export async function POST(request: NextRequest) {
  const parsed = serviceInputSchema.safeParse(await request.json())
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Проверьте поля услуги: название, цену и длительность." },
      { status: 400 }
    )
  }

  const created = createService(parsed.data)
  syncDashboardService(created)
  return NextResponse.json(created, { status: 201 })
}
