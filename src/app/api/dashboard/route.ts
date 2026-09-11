import { NextResponse } from "next/server";
import { dentalRepository } from "@/lib/data/repository";
import { DEMO_CLINIC_ID } from "@/lib/data/seed";

export const dynamic = "force-dynamic";

export async function GET() {
  return NextResponse.json(dentalRepository.getDashboard(DEMO_CLINIC_ID));
}
