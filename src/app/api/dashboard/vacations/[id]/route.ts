import { NextResponse } from "next/server";
import { dentalRepository } from "@/lib/data/repository";
import { DEMO_CLINIC_ID } from "@/lib/data/seed";

export async function DELETE(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  const removed = dentalRepository.deleteAvailabilityException(DEMO_CLINIC_ID, id);
  return removed
    ? new NextResponse(null, { status: 204 })
    : NextResponse.json({ error: "Период не найден." }, { status: 404 });
}
