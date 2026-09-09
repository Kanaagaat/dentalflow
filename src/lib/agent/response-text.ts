/**
 * Модель иногда добавляет Markdown, хотя сообщения показываются как обычный
 * текст в WhatsApp и в симуляторе. Здесь остаётся только аккуратный plain text.
 */
export function formatPatientFacingText(value: string): string {
  const normalized = value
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
