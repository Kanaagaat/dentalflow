import { NextResponse } from "next/server";
import { z } from "zod";
import { dentalRepository } from "@/lib/data/repository";
import { PRIMARY_CLINIC_ID } from "@/lib/data/clinic";
import type { ReminderSettings } from "@/lib/types";
import { requireSession } from "@/lib/auth/guard"

const inputSchema = z.object({
  enabled: z.boolean(),
  leadHours: z.union([z.literal(1), z.literal(2)]),
});

async function getSettings(): Promise<ReminderSettings> {
  const settings = await dentalRepository.getAgentSettings(PRIMARY_CLINIC_ID);
  return {
    enabled: settings.remindersEnabled,
    leadHours: settings.reminderLeadHours,
  };
}

export async function GET(request: Request) {
  const { denied } = await requireSession(request)
  if (denied) return denied

  return NextResponse.json(await getSettings());
}

export async function PUT(request: Request) {
  const { denied } = await requireSession(request)
  if (denied) return denied

  const parsed = inputSchema.safeParse(await request.json());
  if (!parsed.success) {
    return NextResponse.json({ error: "Выберите напоминание за 1 или 2 часа." }, { status: 400 });
  }
  await dentalRepository.updateAgentSettings(PRIMARY_CLINIC_ID, {
    remindersEnabled: parsed.data.enabled,
    reminderLeadHours: parsed.data.leadHours,
  });
  return NextResponse.json(await getSettings());
}
