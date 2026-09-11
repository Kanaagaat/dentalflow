import { NextResponse } from "next/server";
import { z } from "zod";
import { processPatientMessage } from "@/lib/agent/process-message";
import { DEMO_CLINIC_ID } from "@/lib/data/seed";

export const runtime = "nodejs";

const requestSchema = z.object({
  message: z.string().min(1).max(2000),
  conversationId: z.string().min(1).default("simulator_default"),
  patientName: z.string().min(1).default("Тестовый пациент"),
  patientPhone: z.string().min(1).default("+7 700 000 00 01"),
});

export async function POST(request: Request) {
  const parsed = requestSchema.safeParse(await request.json());
  if (!parsed.success) {
    return NextResponse.json({ error: "Введите сообщение" }, { status: 400 });
  }
  const reply = await processPatientMessage({
    clinicId: DEMO_CLINIC_ID,
    ...parsed.data,
  });
  return NextResponse.json(reply);
}
