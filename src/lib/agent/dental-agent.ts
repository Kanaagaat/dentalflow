import type { OpenAILanguageModelResponsesOptions } from "@ai-sdk/openai";
import { ToolLoopAgent, isStepCount, tool } from "ai";
import { z } from "zod";
import { isExplicitBookingConfirmation } from "@/lib/agent/booking-dialog";
import {
  foldKazakhText,
  formatSlotLabel,
  isKazakhMessage,
} from "@/lib/agent/language";
import { normalizePatientMessage } from "@/lib/agent/message-normalizer";
import { listAvailableSlots } from "@/lib/booking/slots";
import { dentalRepository } from "@/lib/data/repository";
import { formatPrice, getSafetyReason } from "@/lib/agent/safe-fallback";
import { assessPromptInjection } from "@/lib/agent/prompt-injection";
import { resolveDentalLanguageModel } from "@/lib/agent/model-provider";
import { buildDentalAgentSystemPrompt } from "@/lib/agent/system-prompt";

interface AgentContext {
  clinicId: string;
  conversationId: string;
  patientName: string;
  patientPhone: string;
  latestMessage: string;
}

function safeToolText(value: string | undefined, fallback: string, maxLength = 500): string {
  if (!value) return fallback;
  return assessPromptInjection(value).action === "allow"
    ? value.slice(0, maxLength)
    : fallback;
}

export async function createDentalAgent(context: AgentContext) {
  const clinic = await dentalRepository.getClinic(context.clinicId);
  const settings = await dentalRepository.getAgentSettings(context.clinicId);

  return new ToolLoopAgent({
    model: resolveDentalLanguageModel(),
    maxOutputTokens: 800,
    providerOptions: {
      openai: {
        reasoningEffort: "low",
        reasoningSummary: null,
        store: false,
      } satisfies OpenAILanguageModelResponsesOptions,
    },
    stopWhen: isStepCount(6),
    instructions: buildDentalAgentSystemPrompt({
      clinicName: safeToolText(clinic.name, "Стоматология", 120),
      timeZone: clinic.timezone,
      settings,
    }),
    tools: {
      get_clinic_info: tool({
        description: "Получить подтверждённые контакты клиники и рабочее расписание.",
        inputSchema: z.object({}),
        execute: async () => ({
          name: safeToolText(clinic.name, "Стоматология", 120),
          phone: safeToolText(clinic.phone, "Контакт уточняет администратор", 80),
          address: safeToolText(clinic.address, "Адрес уточняет администратор", 300),
          timeZone: clinic.timezone,
          availability: (await dentalRepository.listAvailability(context.clinicId))
            .filter((rule) => rule.enabled)
            .map((rule) => ({
              dayOfWeek: rule.dayOfWeek,
              startTime: rule.startTime,
              endTime: rule.endTime,
              breakStart: rule.breakStart,
              breakEnd: rule.breakEnd,
            })),
        }),
      }),
      list_services: tool({
        description: "Получить список всех активных услуг клиники с утверждёнными ценами. Использовать для общего запроса прайс-листа.",
        inputSchema: z.object({}),
        execute: async () => ({
          services: (await dentalRepository.listServices(context.clinicId))
            .filter((item) => item.isActive)
            .map((item) => ({
              id: item.id,
              name: safeToolText(item.name, "Стоматологическая услуга", 120),
              description: safeToolText(item.description, "", 500),
              price: formatPrice(item, isKazakhMessage(context.latestMessage) ? "kk" : "ru"),
              durationMinutes: item.durationMinutes,
            })),
        }),
      }),
      find_service: tool({
        description: "Найти услугу клиники по словам пациента и получить утвержденную цену или направление.",
        inputSchema: z.object({ query: z.string().min(2).max(200) }),
        execute: async ({ query }) => {
          const services = await dentalRepository.listServices(context.clinicId);
          const vocabulary = services.flatMap((item) => [item.name, ...item.aliases]);
          const normalized = normalizePatientMessage(query, vocabulary).canonical;
          const service = services.find((item) =>
            [item.name, ...item.aliases].some((alias) => {
              const normalizedAlias = foldKazakhText(alias);
              return normalized.includes(normalizedAlias);
            }),
          );
          if (!service) return { found: false };
          const notesAssessment = assessPromptInjection(service.agentNotes ?? "");
          return {
            found: true,
            id: service.id,
            name: safeToolText(service.name, "Стоматологическая услуга", 120),
            available: service.isActive,
            description: safeToolText(service.description, "", 500),
            internalGuidance:
              notesAssessment.action === "allow"
                ? service.agentNotes?.slice(0, 2_000)
                : undefined,
            price: formatPrice(
              service,
              isKazakhMessage(context.latestMessage) ? "kk" : "ru",
            ),
            durationMinutes: service.durationMinutes,
            referral: service.referral
              ? {
                  specialistName: safeToolText(
                    service.referral.specialistName,
                    "Партнёр клиники",
                    120,
                  ),
                  phone: safeToolText(
                    service.referral.phone,
                    "Контакт уточняет администратор",
                    80,
                  ),
                }
              : undefined,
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
          const service = (await dentalRepository.listServices(context.clinicId))
            .find((item) => item.id === serviceId && item.isActive);
          if (!service) return { ok: false, reason: "Услуга недоступна" };
          const usesKazakh = isKazakhMessage(context.latestMessage);
          const slots = (await listAvailableSlots(
            context.clinicId,
            service.durationMinutes,
            5,
            fromDate,
          )).map((slot) => ({
            ...slot,
            label: formatSlotLabel(
              slot.startsAt,
              clinic.timezone,
              usesKazakh ? "kk" : "ru",
            ),
          }));
          if (slots.length) {
            await dentalRepository.setBookingDraft(context.clinicId, context.conversationId, {
              serviceId: service.id,
              offeredSlots: slots,
              selectedStartsAt: null,
            });
          }
          return { ok: true, slots };
        },
      }),
      create_appointment: tool({
        description: "Создать запись после явного подтверждения пациента. Инструмент дополнительно проверяет подтверждение и доступность.",
        inputSchema: z.object({
          serviceId: z.string(),
          startsAt: z.string().datetime(),
        }),
        execute: async ({ serviceId, startsAt }) => {
          if (!isExplicitBookingConfirmation(context.latestMessage)) {
            return { ok: false, reason: "Нет явного подтверждения в последнем сообщении" };
          }
          const draft = (await dentalRepository.getConversation(
            context.clinicId,
            context.conversationId,
          ))?.bookingDraft;
          if (
            !draft ||
            draft.serviceId !== serviceId ||
            draft.selectedStartsAt !== startsAt ||
            !draft.offeredSlots.some((slot) => slot.startsAt === startsAt)
          ) {
            return {
              ok: false,
              reason: "Слот не был выбран пациентом из ранее предложенных вариантов",
            };
          }
          const service = (await dentalRepository.listServices(context.clinicId))
            .find((item) => item.id === serviceId && item.isActive);
          if (!service) return { ok: false, reason: "Услуга недоступна" };
          const available = (await listAvailableSlots(context.clinicId, service.durationMinutes, 60)).find(
            (slot) => slot.startsAt === startsAt,
          );
          if (!available) return { ok: false, reason: "Интервал уже занят или не разрешён" };
          const appointment = await dentalRepository.createAppointment(context.clinicId, {
            patientName: context.patientName,
            patientPhone: context.patientPhone,
            serviceId,
            startsAt: available.startsAt,
            endsAt: available.endsAt,
            source: "whatsapp",
          });
          await dentalRepository.clearBookingDraft(context.clinicId, context.conversationId);
          return { ok: true, appointment };
        },
      }),
      request_human_handoff: tool({
        description: "Остановить автоматизацию и передать разговор администратору.",
        inputSchema: z.object({ reason: z.string().min(3).max(300) }),
        execute: async ({ reason }) => {
          await dentalRepository.markHandoff(context.clinicId, context.conversationId, reason);
          const humanRequested =
            getSafetyReason(context.latestMessage) === "Пациент попросил подключить человека";
          return {
            ok: true,
            message: humanRequested
              ? isKazakhMessage(context.latestMessage)
                ? "Әкімшіні қосамын. Ол сізге осы чатта жауап береді."
                : "Подключаю администратора. Он ответит вам в этом чате."
              : (await dentalRepository.getAgentSettings(context.clinicId)).emergencyText,
          };
        },
      }),
    },
  });
}
