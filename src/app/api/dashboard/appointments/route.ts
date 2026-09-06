import { NextResponse } from "next/server";
import { listDashboardAppointments } from "@/lib/dashboard-view";

export const dynamic = "force-dynamic";

export async function GET() {
  return NextResponse.json(listDashboardAppointments());
}
