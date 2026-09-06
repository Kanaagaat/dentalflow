import { NextResponse } from "next/server";
import { dentalRepository } from "@/lib/data/repository";
import { DEMO_CLINIC_ID } from "@/lib/data/seed";

function csvCell(value: string) {
  return `"${value.replaceAll('"', '""')}"`;
}

export async function GET(request: Request) {
  const format = new URL(request.url).searchParams.get("format") ?? "json";
  const conversations = dentalRepository.listConversations(DEMO_CLINIC_ID);
  if (format === "csv") {
    const rows = [["conversation_id", "patient", "role", "created_at", "message"]];
    for (const conversation of conversations) {
      for (const message of conversation.messages) {
        rows.push([
          conversation.id,
          conversation.patientName,
          message.role,
          message.createdAt,
          message.body,
        ]);
      }
    }
    const csv = rows.map((row) => row.map(csvCell).join(",")).join("\n");
    return new Response(csv, {
      headers: {
        "content-type": "text/csv; charset=utf-8",
        "content-disposition": 'attachment; filename="dentalflow-chats.csv"',
      },
    });
  }
  return NextResponse.json({ exportedAt: new Date().toISOString(), conversations });
}
