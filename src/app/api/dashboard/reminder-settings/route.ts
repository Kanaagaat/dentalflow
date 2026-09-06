import { NextResponse } from "next/server";
import { z } from "zod";
import { dentalRepository } from "@/lib/data/repository";
import { DEMO_CLINIC_ID } from "@/lib/data/seed";
import type { ReminderSettings } from "@/lib/types";

const inputSchema = z.object({
  enabled: z.boolean(),
  leadHours: z.union([z.literal(1), z.literal(2)]),
});

function getSettings(): ReminderSettings {
  const settings = dentalRepository.getAgentSettings(DEMO_CLINIC_ID);
  return {
    enabled: settings.remindersEnabled,
    leadHours: settings.reminderLeadHours,
  };
}

export async function GET() {
  return NextResponse.json(getSettings());
}

export async function PUT(request: Request) {
  const parsed = inputSchema.safeParse(await request.json());
  if (!parsed.success) {
    return NextResponse.json({ error: "Выберите напоминание за 1 или 2 часа." }, { status: 400 });
  }
  dentalRepository.updateAgentSettings(DEMO_CLINIC_ID, {
    remindersEnabled: parsed.data.enabled,
    reminderLeadHours: parsed.data.leadHours,
  });
  return NextResponse.json(getSettings());
}
