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
import {
  serviceForStaff,
  servicePriceVariants,
  slotLabelWithStaff,
  staffForService,
  staffLabel,
} from "@/lib/staff/roster";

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
  // Состав врачей нужен уже при сборке промпта: агент должен знать, есть ли в
  // клинике выбор врача, до первого вызова инструмента.
  const roster = (await dentalRepository.listStaff(context.clinicId)).filter(
    (item) => item.isActive,
  );
  const setIntent = (intent: string) =>
    dentalRepository.updateConversationIntent(
      context.clinicId,
      context.conversationId,
      intent,
    );

  /** Цены услуги по врачам. Пусто — цена одна на клинику. */
  const priceVariants = (service: Parameters<typeof servicePriceVariants>[0]) =>
    servicePriceVariants(service, roster, clinic.pricingMode).map((variant) => ({
      staffId: variant.staffId,
      staff: safeToolText(variant.label, "Врач клиники", 120),
      price: formatPrice(
        variant.service,
        isKazakhMessage(context.latestMessage) ? "kk" : "ru",
      ),
    }));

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
      staff: roster.map((item) => safeToolText(staffLabel(item), "Врач клиники", 120)),
      pricingMode: clinic.pricingMode,
    }),
    tools: {
      get_clinic_info: tool({
        description: "Получить подтверждённые контакты клиники и рабочее расписание.",
        inputSchema: z.object({}),
        execute: async () => {
          await setIntent("Информация о клинике");
          return {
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
          };
        },
      }),
      list_services: tool({
        description: "Получить список всех активных услуг клиники с утверждёнными ценами. Использовать для общего запроса прайс-листа.",
        inputSchema: z.object({}),
        execute: async () => {
          await setIntent("Услуги и цены");
          return {
            services: (await dentalRepository.listServices(context.clinicId))
              .filter((item) => item.isActive)
              .map((item) => ({
                id: item.id,
                name: safeToolText(item.name, "Стоматологическая услуга", 120),
                description: safeToolText(item.description, "", 500),
                price: formatPrice(item, isKazakhMessage(context.latestMessage) ? "kk" : "ru"),
                // Заполняется, только когда цена зависит от врача. Пустое поле —
                // цена одна, и перечислять фамилии пациенту незачем.
                priceByStaff: priceVariants(item),
                durationMinutes: item.durationMinutes,
              })),
          };
        },
      }),
      find_service: tool({
        description: "Найти услугу клиники по словам пациента и получить утвержденную цену или направление. В providers — врачи, которые ведут эту услугу.",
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
          if (!service) {
            await setIntent("Услуга не найдена");
            return { found: false };
          }
          await setIntent(service.name);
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
            priceByStaff: priceVariants(service),
            providers: staffForService(roster, service.id).map((item) => ({
              staffId: item.id,
              name: safeToolText(staffLabel(item), "Врач клиники", 120),
              durationMinutes: serviceForStaff(service, item, clinic.pricingMode)
                .durationMinutes,
            })),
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
        description: "Показать только реально свободные интервалы из расписания клиники. У каждого слота в поле staff указан врач, который принимает. staffId в запросе — если пациент выбрал врача.",
        inputSchema: z.object({
          serviceId: z.string(),
          fromDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
          staffId: z.string().max(200).optional(),
        }),
        execute: async ({ serviceId, fromDate, staffId }) => {
          const service = (await dentalRepository.listServices(context.clinicId))
            .find((item) => item.id === serviceId && item.isActive);
          if (!service) return { ok: false, reason: "Услуга недоступна" };
          await setIntent(`Запись: ${service.name}`);
          const chosen = staffId
            ? roster.find((item) => item.id === staffId) ?? null
            : null;
          if (staffId && !chosen) {
            return { ok: false, reason: "Такой врач сейчас не принимает" };
          }
          const usesKazakh = isKazakhMessage(context.latestMessage);
          const slots = (await listAvailableSlots(
            context.clinicId,
            // Длительность приёма у врача может отличаться от каталожной.
            serviceForStaff(service, chosen, clinic.pricingMode).durationMinutes,
            5,
            fromDate,
            { serviceId: service.id, staffId: staffId ?? null },
          )).map((slot) => ({
            ...slot,
            label: slotLabelWithStaff(
              formatSlotLabel(
                slot.startsAt,
                clinic.timezone,
                usesKazakh ? "kk" : "ru",
              ),
              slot.staffName,
              roster.length,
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
          // Врач берётся из предложенного слота, а не из аргументов модели:
          // пациент выбирал время вместе с врачом, и подменить его на этом шаге
          // нельзя.
          const offered = draft.offeredSlots.find((slot) => slot.startsAt === startsAt);
          const available = (await listAvailableSlots(
            context.clinicId,
            service.durationMinutes,
            60,
            undefined,
            { serviceId, staffId: offered?.staffId ?? null },
          )).find((slot) => slot.startsAt === startsAt);
          if (!available) return { ok: false, reason: "Интервал уже занят или не разрешён" };
          const appointment = await dentalRepository.createAppointment(context.clinicId, {
            patientName: context.patientName,
            patientPhone: context.patientPhone,
            serviceId,
            startsAt: available.startsAt,
            endsAt: available.endsAt,
            staffId: available.staffId ?? null,
            source: "whatsapp",
          });
          await dentalRepository.clearBookingDraft(context.clinicId, context.conversationId);
          await setIntent(`Запись создана: ${service.name}`);
          return { ok: true, appointment };
        },
      }),
      list_staff: tool({
        description: "Получить врачей клиники: специальность и услуги, которые они ведут. Использовать, когда пациент спрашивает про врачей или выбирает, к кому записаться.",
        inputSchema: z.object({}),
        execute: async () => {
          await setIntent("Врачи клиники");
          return {
            staff: roster.map((item) => ({
              staffId: item.id,
              name: safeToolText(staffLabel(item), "Врач клиники", 120),
              // Пустой список услуг означает «ведёт все услуги клиники».
              serviceIds: item.services.map((rate) => rate.serviceId),
            })),
          };
        },
      }),
      request_human_handoff: tool({
        description: "Остановить автоматизацию и передать разговор администратору.",
        inputSchema: z.object({ reason: z.string().min(3).max(300) }),
        execute: async ({ reason }) => {
          await dentalRepository.markHandoff(context.clinicId, context.conversationId, reason);
          await setIntent(reason);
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
