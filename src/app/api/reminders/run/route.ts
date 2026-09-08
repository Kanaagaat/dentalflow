import { NextResponse } from "next/server";
import { sendDueRemindersForAllClinics } from "@/lib/reminders/service";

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
  // Один cron на все клиники: у каждой свой номер, но общий планировщик.
  const perClinic = await sendDueRemindersForAllClinics();
  const processed = perClinic.reduce((total, item) => total + item.sent.length, 0);
  return NextResponse.json({
    ok: true,
    clinics: perClinic.length,
    processed,
    results: perClinic,
  });
}
