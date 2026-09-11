/**
 * WhatsApp не размечает текст за автора: список выглядит списком только если в
 * сообщении действительно есть переносы строк. Модель же охотно пишет
 * «• первое • второе • третье» одной строкой — и на телефоне это сплошная
 * лента, в которой не найти ни времени приёма, ни цены.
 *
 * Промпт об этом просит, но просьба — не гарантия, а сообщение уходит пациенту
 * без второго шанса. Поэтому структура восстанавливается здесь.
 */
function restoreLineBreaks(value: string): string {
  // Каждый маркер списка начинает строку. Маркер, уже стоящий после переноса,
  // не трогаем: у него перед точкой вставки перевод строки, а не текст.
  const withBullets = value.replace(/([^\n])[ \t]*•[ \t]*/gu, "$1\n• ");
  if (withBullets.includes("\n")) return withBullets;

  // Нумерованный список, склеенный в одну строку: «1. ... 2. ... 3. ...».
  // Разворачиваем только когда таких меток минимум две — одиночная «2.» посреди
  // предложения списком не является.
  const markers = withBullets.match(/\s\d{1,2}[.)]\s/gu) ?? [];
  return markers.length >= 2
    ? withBullets.replace(/\s(\d{1,2}[.)]\s)/gu, "\n$1")
    : withBullets;
}

/**
 * Модель иногда добавляет Markdown, хотя сообщения показываются как обычный
 * текст в WhatsApp и в симуляторе. Здесь остаётся только аккуратный plain text.
 */
export function formatPatientFacingText(value: string): string {
  const normalized = restoreLineBreaks(value)
    .replace(/\r\n?/gu, "\n")
    .replace(/^\s*```[^\n]*$/gmu, "")
    .replace(/^\s{0,3}#{1,6}\s+/gmu, "")
    .replace(/^\s*[-*+]\s+/gmu, "• ")
    .replace(/\[([^\]]+)\]\((https?:\/\/[^)]+)\)/gu, "$1: $2")
    .replace(/\*\*([^*\n]+)\*\*/gu, "$1")
    .replace(/__([^_\n]+)__/gu, "$1")
    .replace(/~~([^~\n]+)~~/gu, "$1")
    .replace(/`([^`\n]+)`/gu, "$1")
    .replace(/(^|[^\p{L}\p{N}])[*_]([^*_\n]+)[*_](?=$|[^\p{L}\p{N}])/gu, "$1$2");

  const lines: string[] = [];
  let previousContent = "";
  for (const rawLine of normalized.split("\n")) {
    const line = rawLine.trimEnd();
    const content = line.trim();
    if (content && content === previousContent) continue;
    if (!content && lines.at(-1) === "") continue;
    lines.push(line);
    if (content) previousContent = content;
  }
  return lines.join("\n").trim();
}
