import { NextResponse } from "next/server";
import { processPatientMessage } from "@/lib/agent/process-message";
import { dentalRepository } from "@/lib/data/repository";
import { DEMO_CLINIC_ID } from "@/lib/data/seed";
import { deliverMessage, recordDraft } from "@/lib/whatsapp/delivery";
import { extractTextMessages, verifyMetaSignature } from "@/lib/whatsapp/meta";

export const runtime = "nodejs";

export async function GET(request: Request) {
  const url = new URL(request.url);
  const mode = url.searchParams.get("hub.mode");
  const token = url.searchParams.get("hub.verify_token");
  const challenge = url.searchParams.get("hub.challenge");
  if (
    mode === "subscribe" &&
    challenge &&
    process.env.WHATSAPP_VERIFY_TOKEN &&
    token === process.env.WHATSAPP_VERIFY_TOKEN
  ) {
    return new Response(challenge, { status: 200 });
  }
  return NextResponse.json({ error: "Webhook verification failed" }, { status: 403 });
}

export async function POST(request: Request) {
  const rawBody = await request.text();
  if (!verifyMetaSignature(rawBody, request.headers.get("x-hub-signature-256"))) {
    return NextResponse.json({ error: "Invalid signature" }, { status: 401 });
  }

  let payload: unknown;
  try {
    payload = JSON.parse(rawBody);
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }

  const incoming = extractTextMessages(payload);
  const settings = dentalRepository.getAgentSettings(DEMO_CLINIC_ID);
  const results = [];
  for (const message of incoming) {
    const conversationId = `wa_${message.from}`;
    const reply = await processPatientMessage({
      clinicId: DEMO_CLINIC_ID,
      conversationId,
      patientName: message.patientName,
      patientPhone: message.from,
      message: message.body,
      externalId: message.externalId,
    });

    let delivery;
    if (!reply.messageId) {
      delivery = { status: "failed" as const, error: "Ответ не сохранён в диалоге." };
    } else if (settings.mode === "automatic") {
      delivery = await deliverMessage({
        clinicId: DEMO_CLINIC_ID,
        conversationId,
        messageId: reply.messageId,
        to: message.from,
        body: reply.text,
        phoneNumberId: message.phoneNumberId,
      });
      // Недоставленный ответ — это потерянное обращение. Такой диалог должен
      // попасть в очередь к человеку, а не остаться «отвеченным».
      if (delivery.status === "failed") {
        dentalRepository.markHandoff(
          DEMO_CLINIC_ID,
          conversationId,
          `Ответ не доставлен: ${delivery.error ?? "причина неизвестна"}`,
        );
      }
    } else {
      delivery = recordDraft({
        clinicId: DEMO_CLINIC_ID,
        conversationId,
        messageId: reply.messageId,
        mode: settings.mode,
      });
    }

    results.push({ externalId: message.externalId, reply, delivery });
  }

  return NextResponse.json({ ok: true, processed: results.length, results });
}
