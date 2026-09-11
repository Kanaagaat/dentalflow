import { createDentalAgent } from "@/lib/agent/dental-agent";
import { createSafeFallbackReply, getSafetyReason } from "@/lib/agent/safe-fallback";
import { collectProtectedTexts } from "@/lib/agent/system-prompt";
import { listAvailableSlots } from "@/lib/booking/slots";
import { dentalRepository } from "@/lib/data/repository";
import type { AgentReply } from "@/lib/domain-types";
import { recordSecurityEvent } from "@/lib/security/audit";
import { assessIncomingMessage, guardStoredContent } from "@/lib/security/guard";
import { guardAgentOutput } from "@/lib/security/output-guard";
import {
  authorizeBooking,
  hasExplicitConfirmation,
} from "@/lib/security/tool-authorization";
import { createFence, wrapUntrusted } from "@/lib/security/untrusted";
import type { GuardAction, GuardAssessment } from "@/lib/security/types";

/**
 * Ответ вместе с идентификатором сохранённого сообщения: webhook отмечает по
 * нему результат отправки, поэтому «не доставлено» видно в самом диалоге.
 */
export interface ProcessedReply extends AgentReply {
  messageId: string | null;
}

interface ProcessMessageInput {
  clinicId: string;
  conversationId: string;
  patientName: string;
  patientPhone: string;
  message: string;
  externalId?: string;
}

function gatewayConfigured() {
  return Boolean(process.env.AI_GATEWAY_API_KEY || process.env.VERCEL_OIDC_TOKEN);
}

function tryConfirmedFallbackBooking(
  input: ProcessMessageInput,
  risk: GuardAction,
): AgentReply | null {
  if (!hasExplicitConfirmation(input.message)) return null;
  const startsAt = input.message.match(/\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z/)?.[0];
  if (!startsAt) return null;
  const conversation = dentalRepository.getConversation(input.clinicId, input.conversationId);
  const services = dentalRepository.listServices(input.clinicId).filter((item) => item.isActive);
  const service =
    services.find((item) => conversation?.intent.includes(item.name)) ??
    services.find((item) => item.id === "service_consultation") ??
    services[0];
  if (!service) return null;
  const available = listAvailableSlots(input.clinicId, service.durationMinutes, 60).find(
    (slot) => slot.startsAt === startsAt,
  );
  if (!available) {
    return {
      text: "Это время уже недоступно. Покажу актуальные свободные интервалы.",
      mode: "safe_fallback",
      intent: `Запись: ${service.name}`,
      handoff: false,
      slots: listAvailableSlots(input.clinicId, service.durationMinutes, 5),
    };
  }
  // The deterministic path writes to the same table, so it passes the same
  // boundary as the model does.
  const authorized = authorizeBooking({
    clinicId: input.clinicId,
    conversationId: input.conversationId,
    patientName: input.patientName,
    patientPhone: input.patientPhone,
    risk,
    latestMessage: input.message,
  });
  if (!authorized.ok) return null;
  const appointment = dentalRepository.createAppointment(input.clinicId, {
    patientName: input.patientName,
    patientPhone: input.patientPhone,
    serviceId: service.id,
    startsAt: available.startsAt,
    endsAt: available.endsAt,
    source: "simulator",
  });
  return {
    text: `Запись подтверждена: ${available.label}, услуга «${service.name}». Если планы изменятся, напишите сюда. Номер записи: ${appointment.id.slice(0, 8)}.`,
    mode: "safe_fallback",
    intent: `Запись создана: ${service.name}`,
    handoff: false,
  };
}

/**
 * The model path. Everything the model reads travels inside a per-request fence
 * as data, and everything it writes passes the output guard before delivery.
 */
async function runModelReply(
  input: ProcessMessageInput,
  guard: GuardAssessment,
): Promise<AgentReply> {
  const fence = createFence();
  const { agent, systemPrompt } = createDentalAgent({
    clinicId: input.clinicId,
    conversationId: input.conversationId,
    patientName: input.patientName,
    patientPhone: input.patientPhone,
    latestMessage: input.message,
    risk: guard.action,
    fence,
  });

  const conversation = dentalRepository.getConversation(input.clinicId, input.conversationId);
  const history = (conversation?.messages ?? [])
    .slice(-10)
    .map((message) => {
      const body =
        message.role === "agent"
          ? message.body
          : guardStoredContent(
              input.clinicId,
              "история диалога",
              message.body,
              input.conversationId,
            ).text;
      return `${message.role}: ${body}`;
    })
    .join("\n");

  const result = await agent.generate({
    prompt: [
      wrapUntrusted(fence, "история диалога", history),
      wrapUntrusted(fence, "последнее сообщение пациента", input.message),
      "Ответь пациенту по правилам из системной инструкции.",
    ].join("\n\n"),
    abortSignal: AbortSignal.timeout(15_000),
  });

  const guarded = guardAgentOutput(
    result.text.trim(),
    collectProtectedTexts(input.clinicId, systemPrompt),
    fence,
  );
  if (!guarded.safe) {
    recordSecurityEvent({
      clinicId: input.clinicId,
      conversationId: input.conversationId,
      source: "output",
      action: "redacted",
      score: 1,
      categories: ["system_prompt_exfiltration"],
      reason: guarded.findings.join("; "),
      excerpt: result.text,
    });
  }

  const after = dentalRepository.getConversation(input.clinicId, input.conversationId);
  return {
    text: guarded.text || "Передаю вопрос администратору.",
    mode: "ai",
    intent: after?.intent ?? "Обращение пациента",
    handoff: after?.status === "waiting_human",
  };
}

export async function processPatientMessage(
  input: ProcessMessageInput,
): Promise<ProcessedReply> {
  if (input.externalId && dentalRepository.hasExternalMessage(input.clinicId, input.externalId)) {
    const conversation = dentalRepository.getConversation(input.clinicId, input.conversationId);
    const previous = conversation?.messages.toReversed().find((message) => message.role === "agent");
    return {
      text: previous?.body ?? "Сообщение уже обработано.",
      mode: "safe_fallback",
      intent: conversation?.intent ?? "Повторное сообщение",
      handoff: conversation?.status === "waiting_human",
      messageId: previous?.id ?? null,
    };
  }

  const conversation = dentalRepository.ensureConversation(
    input.clinicId,
    input.conversationId,
    input.patientName,
    input.patientPhone,
  );
  // History is read before the new message is stored: the guard needs the
  // previous turns to see an attack that is split across messages.
  const patientHistory = conversation.messages
    .filter((message) => message.role === "patient")
    .map((message) => message.body);

  dentalRepository.addMessage(input.clinicId, input.conversationId, {
    role: "patient",
    body: input.message,
    externalId: input.externalId,
  });

  const settings = dentalRepository.getAgentSettings(input.clinicId);
  const guard = await assessIncomingMessage({
    clinicId: input.clinicId,
    conversationId: input.conversationId,
    message: input.message,
    history: patientHistory,
  });
  const safetyReason = getSafetyReason(input.message);
  let reply: AgentReply;

  if (settings.mode === "paused") {
    dentalRepository.markHandoff(input.clinicId, input.conversationId, "Агент приостановлен");
    reply = {
      text: "Спасибо за сообщение. Сейчас вам ответит администратор.",
      mode: "safe_fallback",
      intent: "Агент приостановлен",
      handoff: true,
    };
  } else if (guard.action === "handoff") {
    // The reply is deliberately neutral: it must not tell the sender what was
    // detected, and a real patient still gets a human.
    const intent = `Подозрительное сообщение: ${guard.reason ?? "попытка изменить правила агента"}`;
    dentalRepository.markHandoff(input.clinicId, input.conversationId, intent);
    reply = {
      text: "Спасибо за сообщение. Подключаю администратора — он ответит вам здесь.",
      mode: "safe_fallback",
      intent,
      handoff: true,
    };
  } else if (safetyReason) {
    dentalRepository.markHandoff(input.clinicId, input.conversationId, safetyReason);
    reply = createSafeFallbackReply(input.clinicId, input.message);
  } else if (guard.action === "restrict") {
    // Deterministic answer only: the model is not called at all, so there is
    // nothing to jailbreak, and the patient still gets services and slots.
    reply = createSafeFallbackReply(input.clinicId, input.message);
    reply.intent = `Ограниченный режим: ${guard.reason ?? "подозрительное сообщение"}`;
  } else if (gatewayConfigured()) {
    try {
      reply = await runModelReply(input, guard);
    } catch {
      reply = createSafeFallbackReply(input.clinicId, input.message);
    }
  } else {
    reply =
      tryConfirmedFallbackBooking(input, guard.action) ??
      createSafeFallbackReply(input.clinicId, input.message);
  }

  dentalRepository.updateConversationIntent(input.clinicId, input.conversationId, reply.intent);
  if (reply.handoff && conversation.status !== "waiting_human") {
    dentalRepository.markHandoff(input.clinicId, input.conversationId, reply.intent);
  }
  const stored = dentalRepository.addMessage(input.clinicId, input.conversationId, {
    role: "agent",
    body: reply.text,
  });
  return { ...reply, messageId: stored.id };
}
