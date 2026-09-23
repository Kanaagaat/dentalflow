import { NextResponse } from "next/server";
import { secretsMatch } from "@/lib/auth/session";
import { processPatientMessage } from "@/lib/agent/process-message";
import { dentalRepository } from "@/lib/data/repository";
import {
  extractHistoryMessages,
  extractOutgoingEchoes,
  extractStatusEvents,
  extractTextMessages,
  getWhatsAppRuntimeStatus,
  isRetryableWhatsAppFailure,
  sendWhatsAppText,
  shouldDeliverWhatsAppReply,
  verifyMetaSignature,
} from "@/lib/whatsapp/meta";
import { resolveChannel, sendingToken, type WhatsAppChannel } from "@/lib/whatsapp/channels";
import { runWhatsAppSingleFlight } from "@/lib/whatsapp/single-flight";
import { recordDeliveryResult, recordDraft } from "@/lib/whatsapp/delivery";
import { recordWhatsappStatusEvent } from "@/lib/usage/repository";

export const runtime = "nodejs";

export async function GET(request: Request) {
  const url = new URL(request.url);
  const mode = url.searchParams.get("hub.mode");
  const token = url.searchParams.get("hub.verify_token");
  const challenge = url.searchParams.get("hub.challenge");
  const expected = process.env.WHATSAPP_VERIFY_TOKEN;
  if (mode === "subscribe" && challenge && expected && secretsMatch(token ?? "", expected)) {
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
  const echoes = extractOutgoingEchoes(payload);
  const statuses = extractStatusEvents(payload);
  const historyMessages = extractHistoryMessages(payload);

  // Meta шлёт номера всех клиник в один вебхук и различает их только полем
  // `phone_number_id`. Клиника берётся из реестра каналов по нему, а не из
  // константы: иначе сообщение пациента второй клиники попало бы в диалоги
  // первой, а ответ ушёл бы под её именем.
  //
  // Канал кешируется в пределах запроса: в пакете Meta обычно несколько
  // сообщений одного номера, и запрос к базе на каждое добавлял бы задержку
  // ровно там, где пациент ждёт ответа.
  const channels = new Map<string, WhatsAppChannel | null>();
  async function channelFor(phoneNumberId: string) {
    const cached = channels.get(phoneNumberId);
    if (cached !== undefined) return cached;
    const resolved = await resolveChannel(phoneNumberId);
    channels.set(phoneNumberId, resolved);
    return resolved;
  }

  // Режим агента у каждой клиники свой, но в пакете он нужен по разу на клинику.
  const settingsByClinic = new Map<string, Awaited<
    ReturnType<typeof dentalRepository.getAgentSettings>
  >>();
  async function settingsFor(clinicId: string) {
    const cached = settingsByClinic.get(clinicId);
    if (cached) return cached;
    const settings = await dentalRepository.getAgentSettings(clinicId);
    settingsByClinic.set(clinicId, settings);
    return settings;
  }

  let processed = 0;
  let skipped = 0;
  let humanReplies = 0;
  let historyImported = 0;
  let hasRetryableDeliveryFailure = false;
  let lastMode: string | null = null;
  let lastHistoryProgress: number | null = null;

  // Delivery statuses не используют clinic_id из payload. Владельца события
  // определяет только phone_number_id из нашего реестра каналов; WAMID затем
  // дополнительно связывается с исходящим сообщением той же клиники.
  for (const status of statuses) {
    const channel = await channelFor(status.phoneNumberId);
    if (!channel) {
      skipped += 1;
      continue;
    }
    const recorded = await recordWhatsappStatusEvent({
      clinicId: channel.clinicId,
      ...status,
    });
    if (recorded.inserted) processed += 1;
    else skipped += 1;
  }

  // Эхо разбирается раньше входящих сообщений: если в том же пакете лежит и
  // ответ сотрудника, и следующая реплика пациента, агент должен увидеть диалог
  // уже взятым человеком и промолчать.
  for (const echo of echoes) {
    const channel = await channelFor(echo.phoneNumberId);
    if (!channel || channel.status !== "active") {
      skipped += 1;
      continue;
    }
    const clinicId = channel.clinicId;
    const patientPhone = echo.to.replace(/\D/g, "");
    const conversationId = `wa_${patientPhone}`;

    // Meta повторяет вебхук при любой заминке, а собственные ответы приложения
    // приходят тем же эхом. Первое отсекается по идентификатору сообщения,
    // второе — по тексту, который уже лежит в переписке.
    if (await dentalRepository.hasExternalMessage(clinicId, echo.externalId)) {
      skipped += 1;
      continue;
    }
    const conversation = await dentalRepository.ensureConversation(
      clinicId,
      conversationId,
      "Пациент WhatsApp",
      patientPhone,
    );
    const ownReply = conversation.messages
      .slice(-12)
      .some((item) => item.role !== "patient" && item.body.trim() === echo.body.trim());
    if (ownReply) {
      skipped += 1;
      continue;
    }

    await dentalRepository.addMessage(clinicId, conversationId, {
      role: "staff",
      body: echo.body,
      externalId: echo.externalId,
      deliveryStatus: "sent",
    });
    // Сотрудник ответил сам — дальше отвечает он. Агент замолкает до тех пор,
    // пока диалог не вернут ему кнопкой «Вернуть агенту» в админке.
    if (conversation.status !== "human_active") {
      await dentalRepository.takeConversation(clinicId, conversationId);
    }
    humanReplies += 1;
  }

  // Синхронизация истории из приложения WhatsApp Business (Coexistence).
  // Только сохраняем — агент не отвечает и не видит эти сообщения как новое
  // обращение: это чужой разговор многомесячной давности, а не то, на что
  // нужно реагировать сейчас.
  for (const hist of historyMessages) {
    const channel = await channelFor(hist.phoneNumberId);
    if (!channel || channel.status !== "active") {
      skipped += 1;
      continue;
    }
    const clinicId = channel.clinicId;
    const conversationId = `wa_${hist.patientPhone}`;
    await dentalRepository.ensureConversation(
      clinicId,
      conversationId,
      "Пациент WhatsApp",
      hist.patientPhone,
    );
    const outcome = await dentalRepository.addHistoryMessage(clinicId, conversationId, {
      role: hist.role,
      body: hist.body,
      externalId: hist.externalId,
      createdAt: hist.occurredAt,
    });
    if (outcome.inserted) {
      historyImported += 1;
      processed += 1;
    } else {
      skipped += 1;
    }
    if (typeof hist.progress === "number") lastHistoryProgress = hist.progress;
  }

  for (const message of incoming) {
    const channel = await channelFor(message.phoneNumberId);
    if (!channel || channel.status !== "active") {
      // Незнакомый или приостановленный номер. Пропускаем молча: ответить
      // «от кого-нибудь» хуже, чем не ответить вовсе, а 200 в ответ Meta не
      // заставляет её повторять событие, которое всё равно некому обработать.
      skipped += 1;
      console.warn("[whatsapp-webhook] сообщение с необслуживаемого номера", {
        phoneNumberId: message.phoneNumberId,
        known: Boolean(channel),
        status: channel?.status ?? null,
      });
      continue;
    }

    const clinicId = channel.clinicId;
    const settings = await settingsFor(clinicId);
    const runtimeStatus = getWhatsAppRuntimeStatus(settings.mode);
    lastMode = runtimeStatus.mode;

    const flight = await runWhatsAppSingleFlight(
      `${clinicId}:${message.externalId}`,
      async () => {
        const reply = await processPatientMessage({
          clinicId,
          conversationId: `wa_${message.from}`,
          patientName: message.patientName,
          patientPhone: message.from,
          message: message.body,
          externalId: message.externalId,
          attachment: message.attachment,
          runtimeMode: runtimeStatus.mode,
        });
        const alreadyDelivered = await dentalRepository.hasDeliveredExternalReply(
          clinicId,
          message.externalId,
        );
        const shouldSend =
          !reply.silent &&
          shouldDeliverWhatsAppReply(runtimeStatus.mode, alreadyDelivered);
        const delivery = shouldSend
          ? await sendWhatsAppText(
              message.from,
              reply.text,
              channel.phoneNumberId,
              sendingToken(channel),
            )
          : {
              sent: false as const,
              reason: alreadyDelivered
                ? "Reply already delivered"
                : `Agent mode: ${runtimeStatus.mode}`,
            };
        if (delivery.sent) {
          await dentalRepository.markExternalReplyDelivered(
            clinicId,
            message.externalId,
          );
        }
        const retryableFailure =
          shouldSend && !delivery.sent && isRetryableWhatsAppFailure(delivery);

        // Результат отправки пишется рядом с ответом агента: в админке видно
        // «не доставлено» и причину, а не молчащий номер.
        const conversationId = `wa_${message.from}`;
        const replyMessage = await dentalRepository.findReplyMessage(
          clinicId,
          message.externalId,
        );
        if (replyMessage) {
          if (shouldSend || alreadyDelivered) {
            const outcome = await recordDeliveryResult({
              clinicId,
              conversationId,
              messageId: replyMessage.id,
              delivery: alreadyDelivered ? { sent: true } : delivery,
              phoneNumberId: channel.phoneNumberId,
              categoryHint: "service",
            });
            // Постоянный отказ — это потерянное обращение: диалог уходит
            // человеку. Временный отказ Meta повторит сама.
            if (outcome.status === "failed" && !retryableFailure) {
              await dentalRepository.markHandoff(
                clinicId,
                conversationId,
                `Ответ не доставлен: ${outcome.error ?? "причина неизвестна"}`,
              );
            }
          } else {
            await recordDraft({
              clinicId,
              conversationId,
              messageId: replyMessage.id,
              mode: runtimeStatus.mode,
            });
          }
        }

        if (shouldSend && !delivery.sent) {
          console.error("[whatsapp-webhook] reply was not delivered", {
            clinicId,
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
    processed,
    skipped,
    humanReplies,
    historyMessages: historyMessages.length,
    historyImported,
    historyProgress: lastHistoryProgress,
    statusEvents: statuses.length,
    clinics: settingsByClinic.size,
    mode: lastMode,
  });

  return NextResponse.json(
    {
      ok: !hasRetryableDeliveryFailure,
      processed,
      skipped,
      humanReplies,
      historyImported,
      mode: lastMode,
    },
    { status: hasRetryableDeliveryFailure ? 503 : 200 },
  );
}
