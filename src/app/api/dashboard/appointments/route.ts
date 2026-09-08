import { NextResponse } from "next/server";
import { listDashboardAppointments } from "@/lib/dashboard-view";
import { requireSession } from "@/lib/auth/guard"

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const { user, denied } = await requireSession(request)
  if (denied) return denied

  return NextResponse.json(await listDashboardAppointments(user.clinicId));
}
