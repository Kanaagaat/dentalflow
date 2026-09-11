/**
 * Эмодзи в ответах пациенту.
 *
 * Переписка клиники — это не чат поддержки: сплошной текст одинаковых абзацев
 * читается тяжело, а значок в начале блока сразу показывает, о чём речь —
 * время, цена, подтверждение. Значок ставится на блок, а не на каждую строку:
 * там, где эмодзи стоит везде, он перестаёт что-либо означать.
 *
 * Формальный тон отключает их полностью. Это не косметика: клиника, выбравшая
 * официальный тон, обычно и переписку ведёт официальную, и смайлик там читается
 * как несерьёзность.
 */
import type { AgentSettings } from "@/lib/domain-types";

export const AGENT_EMOJI = {
  greeting: "👋",
  slots: "🗓",
  price: "💰",
  services: "🦷",
  confirmed: "✅",
  rescheduled: "🔄",
  cancelled: "🚫",
  staff: "👩‍⚕️",
  patient: "👤",
  address: "📍",
  phone: "📞",
  hours: "🕘",
  number: "🔖",
  check: "📝",
  choose: "👇",
} as const;

export type AgentEmoji = keyof typeof AGENT_EMOJI;

/**
 * Значок с пробелом — так его можно просто подставить перед текстом. Для
 * формального тона возвращается пустая строка, и текст не меняется вовсе.
 */
export function emojiPrefix(tone: AgentSettings["tone"], key: AgentEmoji): string {
  return tone === "formal" ? "" : `${AGENT_EMOJI[key]} `;
}

/**
 * Значок в конце фразы: «Выберите удобное время 👇». В формальном тоне пусто.
 */
export function emojiSuffix(tone: AgentSettings["tone"], key: AgentEmoji): string {
  return tone === "formal" ? "" : ` ${AGENT_EMOJI[key]}`;
}

/**
 * Строка карточки записи. Значок заменяет подпись: «🗓 пн, 14 сент., 09:00».
 * В формальном тоне значков нет, и без подписи строка была бы непонятной —
 * там она выглядит как «Дата и время: пн, 14 сент., 09:00».
 */
export function detailLine(
  tone: AgentSettings["tone"],
  key: AgentEmoji,
  label: string,
  value: string,
): string {
  return tone === "formal" ? `${label}: ${value}` : `${AGENT_EMOJI[key]} ${value}`;
}

/**
 * Номер варианта в списке: «1️⃣». Цифра-значок заметнее «1.» и не сливается с
 * датой, которая стоит сразу за ней. В формальном тоне — обычная «1.».
 */
export function optionMark(tone: AgentSettings["tone"], index: number): string {
  if (tone === "formal" || index > 9) return `${index + 1}.`;
  return index === 9 ? "🔟" : `${index + 1}️⃣`;
}

/** Нумерованный список вариантов, по строке на вариант. */
export function optionList(tone: AgentSettings["tone"], items: string[]): string {
  return items.map((item, index) => `${optionMark(tone, index)} ${item}`).join("\n");
}
