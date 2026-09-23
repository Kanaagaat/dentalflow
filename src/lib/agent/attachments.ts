/**
 * Сообщения пациента, которые агент прочитать не может: голосовые, фото,
 * видео, документы, геолокация, контакт.
 *
 * Раньше вебхук молча отбрасывал всё, кроме текста: пациент отправлял
 * голосовое — самый обычный способ писать в WhatsApp — и не получал ответа
 * вовсе, а в админке не оставалось и следа обращения. Теперь такое сообщение
 * попадает в переписку подписью в квадратных скобках, и агент отвечает на него.
 */

import type { ReplyLanguage } from "@/lib/agent/language";

export type PatientAttachment = "audio" | "image" | "video" | "document" | "location" | "contacts";

/** Подпись в переписке: по ней администратор видит, что пришло. */
export const ATTACHMENT_LABEL: Record<PatientAttachment, string> = {
  audio: "[Голосовое сообщение]",
  image: "[Фото]",
  video: "[Видео]",
  document: "[Документ]",
  location: "[Геолокация]",
  contacts: "[Контакт]",
};

/** Текст сообщения в переписке: подпись и, если есть, подпись пациента к файлу. */
export function attachmentBody(kind: PatientAttachment, caption?: string | null): string {
  const text = caption?.trim();
  return text ? `${ATTACHMENT_LABEL[kind]} ${text}` : ATTACHMENT_LABEL[kind];
}

/** Сообщение в переписке — вложение, а не текст пациента. */
export function isAttachmentBody(body: string): boolean {
  return Object.values(ATTACHMENT_LABEL).some((label) => body.startsWith(label));
}

/** Первое вложение: попросить написать текстом. */
export const ASK_FOR_TEXT: Record<ReplyLanguage, string> = {
  ru: "Я пока не умею слушать голосовые и смотреть фото и файлы.\n\nНапишите, пожалуйста, вопрос текстом — отвечу сразу.",
  kk: "Мен әзірге дауыстық хабарламаларды тыңдап, фото мен файлдарды көре алмаймын.\n\nСұрағыңызды мәтінмен жазыңызшы — бірден жауап беремін.",
  en: "I can't listen to voice messages or view photos and files yet.\n\nPlease type your question — I'll answer right away.",
};

/** Второе вложение подряд: пациенту удобнее так, пусть посмотрит человек. */
export const PASS_TO_ADMIN: Record<ReplyLanguage, string> = {
  ru: "Передаю ваше сообщение администратору — он посмотрит его и ответит здесь.",
  kk: "Хабарламаңызды әкімшіге жіберемін — ол қарап, осы жерде жауап береді.",
  en: "I'm passing your message to the administrator — they'll look at it and reply here.",
};
