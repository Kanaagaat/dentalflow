import { ToolLoopAgent, isStepCount, tool } from "ai";
import { z } from "zod";
import { buildSystemPrompt } from "@/lib/agent/system-prompt";
import { formatPrice } from "@/lib/agent/safe-fallback";
import { listAvailableSlots } from "@/lib/booking/slots";
import { dentalRepository } from "@/lib/data/repository";
import { guardStoredContent } from "@/lib/security/guard";
import {
  authorizeBooking,
  authorizeRead,
  type ToolContext,
} from "@/lib/security/tool-authorization";
import type { GuardAction } from "@/lib/security/types";

/** Owner-authored text is trusted; only a blatant injection inside it is cut. */
const STORED_CONTENT_THRESHOLD = 0.7;

interface AgentContext {
  clinicId: string;
  conversationId: string;
  patientName: string;
  patientPhone: string;
  latestMessage: string;
  /** Guard verdict for `latestMessage`. */
  risk: GuardAction;
  /** Delimiter of untrusted blocks in the prompt built by process-message. */
  fence: string;
}

export function createDentalAgent(context: AgentContext) {
  const clinic = dentalRepository.getClinic(context.clinicId);
  const settings = dentalRepository.getAgentSettings(context.clinicId);
  const toolContext: ToolContext = {
    clinicId: context.clinicId,
    conversationId: context.conversationId,
    patientName: context.patientName,
    patientPhone: context.patientPhone,
    risk: context.risk,
    latestMessage: context.latestMessage,
  };

  const systemPrompt = buildSystemPrompt({
    clinic,
    settings,
    fence: context.fence,
    risk: context.risk,
  });

  const agent = new ToolLoopAgent({
    model: process.env.AI_MODEL || "openai/gpt-5.6-luna",
    stopWhen: isStepCount(6),
    instructions: systemPrompt,
    tools: {
      find_service: tool({
        description: "Найти услугу клиники по словам пациента и получить утверждённую цену или направление.",
        inputSchema: z.object({ query: z.string().min(2) }),
        execute: async ({ query }) => {
          const allowed = authorizeRead(toolContext, "find_service");
          if (!allowed.ok) return { ok: false, reason: allowed.reason };

          const normalized = query.toLocaleLowerCase("ru-RU").replace(/ё/g, "е");
          const service = dentalRepository.listServices(context.clinicId).find((item) =>
            [item.name, ...item.aliases].some((alias) =>
              normalized.includes(alias.toLocaleLowerCase("ru-RU").replace(/ё/g, "е")),
            ),
          );
          if (!service) return { found: false };
          return {
            found: true,
            id: service.id,
            name: service.name,
            available: service.isActive,
            description: guardStoredContent(
              context.clinicId,
              "описание услуги",
              service.description,
              context.conversationId,
              STORED_CONTENT_THRESHOLD,
            ).text,
            internalGuidance: service.agentNotes
              ? guardStoredContent(
                  context.clinicId,
                  "внутренняя заметка услуги",
                  service.agentNotes,
                  context.conversationId,
                  STORED_CONTENT_THRESHOLD,
                ).text
              : undefined,
            price: formatPrice(service),
            durationMinutes: service.durationMinutes,
            referral: service.referral,
          };
        },
      }),
      list_available_slots: tool({
        description: "Показать только реально свободные интервалы из расписания клиники.",
        inputSchema: z.object({
          serviceId: z.string(),
          fromDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
        }),
        execute: async ({ serviceId, fromDate }) => {
          const allowed = authorizeRead(toolContext, "list_available_slots");
          if (!allowed.ok) return { ok: false, reason: allowed.reason };

          const service = dentalRepository
            .listServices(context.clinicId)
            .find((item) => item.id === serviceId && item.isActive);
          if (!service) return { ok: false, reason: "Услуга недоступна" };
          return {
            ok: true,
            slots: listAvailableSlots(
              context.clinicId,
              service.durationMinutes,
              5,
              fromDate,
            ),
          };
        },
      }),
      create_appointment: tool({
        description:
          "Создать запись после явного подтверждения пациента. Сервер повторно проверяет подтверждение, права и доступность.",
        inputSchema: z.object({
          serviceId: z.string(),
          startsAt: z.string().datetime(),
        }),
        execute: async ({ serviceId, startsAt }) => {
          // Identity is never taken from the model: name, phone and clinic come
          // from the transport session in `toolContext`.
          const allowed = authorizeBooking(toolContext);
          if (!allowed.ok) return { ok: false, reason: allowed.reason };

          const service = dentalRepository
            .listServices(context.clinicId)
            .find((item) => item.id === serviceId && item.isActive);
          if (!service) return { ok: false, reason: "Услуга недоступна" };
          const available = listAvailableSlots(context.clinicId, service.durationMinutes, 60).find(
            (slot) => slot.startsAt === startsAt,
          );
          if (!available) return { ok: false, reason: "Интервал уже занят или не разрешён" };
          const appointment = dentalRepository.createAppointment(context.clinicId, {
            patientName: context.patientName,
            patientPhone: context.patientPhone,
            serviceId,
            startsAt: available.startsAt,
            endsAt: available.endsAt,
            source: "whatsapp",
          });
          return { ok: true, appointment };
        },
      }),
      request_human_handoff: tool({
        description: "Остановить автоматизацию и передать разговор администратору.",
        inputSchema: z.object({ reason: z.string().min(3) }),
        execute: async ({ reason }) => {
          dentalRepository.markHandoff(context.clinicId, context.conversationId, reason);
          return {
            ok: true,
            message: dentalRepository.getAgentSettings(context.clinicId).emergencyText,
          };
        },
      }),
    },
  });

  // The output guard needs the exact prompt text to detect a leak of it.
  return { agent, systemPrompt };
}
