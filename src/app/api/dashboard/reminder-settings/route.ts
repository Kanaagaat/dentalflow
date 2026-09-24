import { NextResponse } from "next/server";
import { z } from "zod";
import { dentalRepository } from "@/lib/data/repository";
import { scheduleUpcomingReminders } from "@/lib/reminders/queue";
import type { ReminderSettings } from "@/lib/types";
import { requireSession } from "@/lib/auth/guard"

const inputSchema = z.object({
  enabled: z.boolean(),
  leadHours: z.union([z.literal(1), z.literal(2)]),
});

async function getSettings(clinicId: string): Promise<ReminderSettings> {
  const settings = await dentalRepository.getAgentSettings(clinicId);
  return {
    enabled: settings.remindersEnabled,
    leadHours: settings.reminderLeadHours,
  };
}

export async function GET(request: Request) {
  const { user, denied } = await requireSession(request)
  if (denied) return denied

  return NextResponse.json(await getSettings(user.clinicId));
}

export async function PUT(request: Request) {
  const { user, denied } = await requireSession(request)
  if (denied) return denied

  const parsed = inputSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "Выберите напоминание за 1 или 2 часа." }, { status: 400 });
  }
  await dentalRepository.updateAgentSettings(user.clinicId, {
    remindersEnabled: parsed.data.enabled,
    reminderLeadHours: parsed.data.leadHours,
  });
  // Включили напоминания или поменяли упреждение — у записей новый срок, и
  // будильники к нему нужно поставить сейчас, а не ждать тика планировщика.
  await scheduleUpcomingReminders(user.clinicId).catch((error: unknown) => {
    console.error("[reminders-queue] дозапись после смены настроек не удалась", {
      clinicId: user.clinicId,
      message: error instanceof Error ? error.message : String(error),
    });
  });
  return NextResponse.json(await getSettings(user.clinicId));
}
