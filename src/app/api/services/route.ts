import { NextResponse } from "next/server";
import { z } from "zod";
import { dentalRepository } from "@/lib/data/repository";
import { DEMO_CLINIC_ID } from "@/lib/data/seed";

const updateServiceSchema = z.object({
  id: z.string(),
  name: z.string().min(2).optional(),
  description: z.string().optional(),
  agentNotes: z.string().max(2000).optional(),
  priceType: z.enum(["fixed", "range", "after_exam"]).optional(),
  priceFrom: z.number().nonnegative().nullable().optional(),
  priceTo: z.number().nonnegative().nullable().optional(),
  durationMinutes: z.number().int().min(15).max(240).optional(),
  isActive: z.boolean().optional(),
});

export async function GET() {
  return NextResponse.json(dentalRepository.listServices(DEMO_CLINIC_ID));
}

export async function PATCH(request: Request) {
  const parsed = updateServiceSchema.safeParse(await request.json());
  if (!parsed.success) {
    return NextResponse.json({ error: "Некорректные данные", details: parsed.error.flatten() }, { status: 400 });
  }
  const { id, ...patch } = parsed.data;
  try {
    return NextResponse.json(dentalRepository.updateService(DEMO_CLINIC_ID, id, patch));
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Не удалось сохранить услугу" },
      { status: 404 },
    );
  }
}
