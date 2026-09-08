import { NextResponse } from "next/server";
import { processPatientMessage } from "@/lib/agent/process-message";
import { dentalRepository } from "@/lib/data/repository";
import { PRIMARY_CLINIC_ID } from "@/lib/data/clinic";
import {
  extractTextMessages,
  getWhatsAppRuntimeStatus,
  isRetryableWhatsAppFailure,
  sendWhatsAppText,
  shouldDeliverWhatsAppReply,
  verifyMetaSignature,
} from "@/lib/whatsapp/meta";
import { runWhatsAppSingleFlight } from "@/lib/whatsapp/single-flight";
import { recordDeliveryResult, recordDraft } from "@/lib/whatsapp/delivery";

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
  const settings = await dentalRepository.getAgentSettings(PRIMARY_CLINIC_ID);
  const runtimeStatus = getWhatsAppRuntimeStatus(settings.mode);
  let processed = 0;
  let hasRetryableDeliveryFailure = false;
  for (const message of incoming) {
    const flight = await runWhatsAppSingleFlight(
      `${PRIMARY_CLINIC_ID}:${message.externalId}`,
      async () => {
        const reply = await processPatientMessage({
          clinicId: PRIMARY_CLINIC_ID,
          conversationId: `wa_${message.from}`,
          patientName: message.patientName,
          patientPhone: message.from,
          message: message.body,
          externalId: message.externalId,
          runtimeMode: runtimeStatus.mode,
        });
        const alreadyDelivered = await dentalRepository.hasDeliveredExternalReply(
          PRIMARY_CLINIC_ID,
          message.externalId,
        );
        const shouldSend = shouldDeliverWhatsAppReply(
          runtimeStatus.mode,
          alreadyDelivered,
        );
        const delivery = shouldSend
          ? await sendWhatsAppText(message.from, reply.text, message.phoneNumberId)
          : {
              sent: false as const,
              reason: alreadyDelivered
                ? "Reply already delivered"
                : `Agent mode: ${runtimeStatus.mode}`,
            };
        if (delivery.sent) {
          await dentalRepository.markExternalReplyDelivered(
            PRIMARY_CLINIC_ID,
            message.externalId,
          );
        }
        const retryableFailure =
          shouldSend && !delivery.sent && isRetryableWhatsAppFailure(delivery);

        // Результат отправки пишется рядом с ответом агента: в админке видно
        // «не доставлено» и причину, а не молчащий номер.
        const conversationId = `wa_${message.from}`;
        const replyMessage = await dentalRepository.findReplyMessage(
          PRIMARY_CLINIC_ID,
          message.externalId,
        );
        if (replyMessage) {
          if (shouldSend || alreadyDelivered) {
            const outcome = await recordDeliveryResult({
              clinicId: PRIMARY_CLINIC_ID,
              conversationId,
              messageId: replyMessage.id,
              delivery: alreadyDelivered ? { sent: true } : delivery,
            });
            // Постоянный отказ — это потерянное обращение: диалог уходит
            // человеку. Временный отказ Meta повторит сама.
            if (outcome.status === "failed" && !retryableFailure) {
              await dentalRepository.markHandoff(
                PRIMARY_CLINIC_ID,
                conversationId,
                `Ответ не доставлен: ${outcome.error ?? "причина неизвестна"}`,
              );
            }
          } else {
            await recordDraft({
              clinicId: PRIMARY_CLINIC_ID,
              conversationId,
              messageId: replyMessage.id,
              mode: runtimeStatus.mode,
            });
          }
        }

        if (shouldSend && !delivery.sent) {
          console.error("[whatsapp-webhook] reply was not delivered", {
            mode: runtimeStatus.mode,
            reason: delivery.reason,
            metaCode: "metaCode" in delivery ? delivery.metaCode : null,
            metaSubcode: "metaSubcode" in delivery ? delivery.metaSubcode : null,
          });
        }
        return { retryableFailure };
      },
    );
    processed += 1;
    if (flight.value.retryableFailure) {
      hasRetryableDeliveryFailure = true;
    }
  }

  console.info("[whatsapp-webhook] event processed", {
    incomingTextMessages: incoming.length,
    automatic: runtimeStatus.mode === "automatic",
    configured: runtimeStatus.configured,
  });

  return NextResponse.json(
    {
      ok: !hasRetryableDeliveryFailure,
      processed,
      mode: runtimeStatus.mode,
    },
    { status: hasRetryableDeliveryFailure ? 503 : 200 },
  );
}
