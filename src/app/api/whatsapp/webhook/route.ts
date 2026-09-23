import { NextResponse } from "next/server";
import { secretsMatch } from "@/lib/auth/session";
import { dentalRepository } from "@/lib/data/repository";
import {
  extractHistoryMessages,
  extractOutgoingEchoes,
  extractStatusEvents,
  extractTextMessages,
  verifyMetaSignature,
} from "@/lib/whatsapp/meta";
import { resolveChannel, type WhatsAppChannel } from "@/lib/whatsapp/channels";
import { handleIncomingMessage } from "@/lib/whatsapp/incoming";
import { enqueueIncomingMessage } from "@/lib/whatsapp/incoming-queue";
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

  let processed = 0;
  let queued = 0;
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

    // Ответ агента готовится в очереди: Meta получает 200 сразу, а не после
    // того, как модель подумала. Эхо, статусы и история выше уже сохранены —
    // агент увидит диалог в актуальном состоянии.
    const job = { clinicId: channel.clinicId, message };
    if (await enqueueIncomingMessage(job)) {
      queued += 1;
      processed += 1;
      continue;
    }

    // Очередь недоступна (локально, в тестах, сбой публикации) — обрабатываем
    // сами, как до очереди: временный отказ Meta тогда повторит сама Meta.
    const result = await handleIncomingMessage(job, { channel });
    processed += 1;
    if (result.mode) lastMode = result.mode;
    if (result.retryableFailure) hasRetryableDeliveryFailure = true;
  }

  console.info("[whatsapp-webhook] event processed", {
    incomingTextMessages: incoming.length,
    processed,
    queued,
    skipped,
    humanReplies,
    historyMessages: historyMessages.length,
    historyImported,
    historyProgress: lastHistoryProgress,
    statusEvents: statuses.length,
    mode: lastMode,
  });

  return NextResponse.json(
    {
      ok: !hasRetryableDeliveryFailure,
      processed,
      queued,
      skipped,
      humanReplies,
      historyImported,
      mode: lastMode,
    },
    { status: hasRetryableDeliveryFailure ? 503 : 200 },
  );
}
