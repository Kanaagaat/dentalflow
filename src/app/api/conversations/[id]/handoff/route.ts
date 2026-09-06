import { NextResponse } from "next/server";
import { z } from "zod";
import { dentalRepository } from "@/lib/data/repository";
import { DEMO_CLINIC_ID } from "@/lib/data/seed";

const bodySchema = z.object({ reason: z.string().min(3).default("Администратор взял диалог") });

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  const parsed = bodySchema.safeParse(await request.json());
  if (!parsed.success) return NextResponse.json({ error: "Нужна причина" }, { status: 400 });
  try {
    dentalRepository.markHandoff(DEMO_CLINIC_ID, id, parsed.data.reason);
    return NextResponse.json(dentalRepository.getConversation(DEMO_CLINIC_ID, id));
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Диалог не найден" },
      { status: 404 },
    );
  }
}
