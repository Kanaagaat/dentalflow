import { NextResponse } from "next/server";
import { dentalRepository } from "@/lib/data/repository";
import { requireSession } from "@/lib/auth/guard"

export async function DELETE(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { user, denied } = await requireSession(request)
  if (denied) return denied

  const { id } = await params;
  const removed = await dentalRepository.deleteAvailabilityException(user.clinicId, id);
  return removed
    ? new NextResponse(null, { status: 204 })
    : NextResponse.json({ error: "Период не найден." }, { status: 404 });
}
