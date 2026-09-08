import { NextResponse } from "next/server";
import { getAIModelStatus } from "@/lib/agent/model-provider";
import { requireSession } from "@/lib/auth/guard"

export const runtime = "nodejs";

export async function GET(request: Request) {
  const { denied } = await requireSession(request)
  if (denied) return denied

  const status = getAIModelStatus();
  return NextResponse.json({
    configured: status.configured,
    provider: status.provider,
    model: status.model,
  });
}
