import { NextResponse } from "next/server";
import { z } from "zod";
import { dentalRepository } from "@/lib/data/repository";
import { DEMO_CLINIC_ID } from "@/lib/data/seed";

const updateRuleSchema = z.object({
  id: z.string(),
  enabled: z.boolean().optional(),
  startTime: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/).optional(),
  endTime: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/).optional(),
  breakStart: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/).nullable().optional(),
  breakEnd: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/).nullable().optional(),
  slotMinutes: z.number().int().min(15).max(240).optional(),
});

export async function GET() {
  return NextResponse.json(dentalRepository.listAvailability(DEMO_CLINIC_ID));
}

export async function PATCH(request: Request) {
  const parsed = updateRuleSchema.safeParse(await request.json());
  if (!parsed.success) {
    return NextResponse.json({ error: "Некорректный интервал", details: parsed.error.flatten() }, { status: 400 });
  }
  const { id, ...patch } = parsed.data;
  if (patch.startTime && patch.endTime && patch.startTime >= patch.endTime) {
    return NextResponse.json({ error: "Начало должно быть раньше окончания" }, { status: 400 });
  }
  try {
    return NextResponse.json(dentalRepository.updateAvailability(DEMO_CLINIC_ID, id, patch));
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Не удалось сохранить расписание" },
      { status: 404 },
    );
  }
}
