import {
  isKazakhMessage,
  resolveTemplateLanguage,
  type AgentLanguage,
  type ReplyLanguage,
} from "@/lib/agent/language";
import type { Conversation } from "@/lib/domain-types";

/**
 * Кто ведёт диалог после переключения в админке: `staff` — администратор нажал
 * «Взять», `agent` — «Вернуть агенту».
 */
export type HandoverTarget = "staff" | "agent";

/**
 * Шаблонные сообщения пациенту о переходе диалога.
 *
 * Пишутся от лица администратора — это его действие, и в переписке они лежат
 * как его сообщения. Возврат агенту сформулирован как «если вопросов больше
 * нет»: администратор не обрывает разговор, а даёт пациенту договорить.
 */
export const HANDOVER_NOTICE: Record<HandoverTarget, Record<ReplyLanguage, string>> = {
  staff: {
    ru: "Здравствуйте! К диалогу подключился администратор клиники, дальше вам отвечает он.",
    kk: "Сәлеметсіз бе! Диалогқа клиника әкімшісі қосылды, әрі қарай сізге ол жауап береді.",
    en: "Hello! A clinic administrator has joined the chat and will reply to you from here.",
  },
  agent: {
    ru: "Если у вас больше нет вопросов, передаю диалог виртуальному ассистенту клиники. Он ответит в любое время и поможет записаться на приём.",
    kk: "Басқа сұрақтарыңыз болмаса, диалогты клиниканың виртуалды көмекшісіне беремін. Ол кез келген уақытта жауап беріп, қабылдауға жазылуға көмектеседі.",
    en: "If you have no more questions, I'm handing this chat over to the clinic's virtual assistant. It replies at any time and can book you an appointment.",
  },
};

/**
 * Текст сообщения на языке пациента.
 *
 * Язык задаёт настройка клиники; в режиме «Русский и казахский» его выбирает
 * пациент — по последнему своему сообщению, как и шаблонные ответы агента.
 */
export function handoverNoticeText(
  target: HandoverTarget,
  configured: AgentLanguage,
  conversation: Pick<Conversation, "messages">,
): string {
  const lastPatient = conversation.messages.findLast((message) => message.role === "patient");
  const language = resolveTemplateLanguage(
    configured,
    Boolean(lastPatient && isKazakhMessage(lastPatient.body)),
  );
  return HANDOVER_NOTICE[target][language];
}

const RETURN_TO_AGENT_NOTICES = new Set(Object.values(HANDOVER_NOTICE.agent));

/** Это сообщение о возврате диалога ассистенту. */
export function isReturnToAgentNotice(text: string): boolean {
  return RETURN_TO_AGENT_NOTICES.has(text.trim());
}
