import { NextResponse } from "next/server"
import { getDashboardOverview } from "@/lib/dashboard-view"

export async function GET() {
  return NextResponse.json(getDashboardOverview())
}
