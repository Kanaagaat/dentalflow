import { NextResponse } from "next/server";
import { z } from "zod";
import { dentalRepository } from "@/lib/data/repository";
import { DEMO_CLINIC_ID } from "@/lib/data/seed";

const settingsSchema = z.object({
  mode: z.enum(["draft", "automatic", "paused"]).optional(),
  language: z.enum(["ru", "kk", "ru_kk"]).optional(),
  greeting: z.string().min(10).max(1000).optional(),
  tone: z.enum(["warm", "neutral", "formal"]).optional(),
  emergencyText: z.string().min(20).max(1000).optional(),
});

export async function PATCH(request: Request) {
  const parsed = settingsSchema.safeParse(await request.json());
  if (!parsed.success) {
    return NextResponse.json({ error: "Проверьте настройки", details: parsed.error.flatten() }, { status: 400 });
  }
  return NextResponse.json(dentalRepository.updateAgentSettings(DEMO_CLINIC_ID, parsed.data));
}
