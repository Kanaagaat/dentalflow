import { NextResponse } from "next/server";
import { getAIModelStatus } from "@/lib/agent/model-provider";

export const runtime = "nodejs";

export async function GET() {
  const status = getAIModelStatus();
  return NextResponse.json({
    configured: status.configured,
    provider: status.provider,
    model: status.model,
  });
}
