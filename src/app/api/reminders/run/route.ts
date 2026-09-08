import { NextResponse } from "next/server";
import { sendDueAppointmentReminders } from "@/lib/reminders/service";
import { PRIMARY_CLINIC_ID } from "@/lib/data/clinic";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET;
  if (secret && request.headers.get("authorization") !== `Bearer ${secret}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (process.env.NODE_ENV === "production" && !secret) {
    return NextResponse.json({ error: "CRON_SECRET is not configured" }, { status: 503 });
  }
  const results = await sendDueAppointmentReminders(PRIMARY_CLINIC_ID);
  return NextResponse.json({ ok: true, processed: results.length, results });
}
