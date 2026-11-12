import { after } from "next/server";

/**
 * Работа, которой ответ ждать не должен: выполняется после того, как ответ
 * ушёл клиенту. На Vercel функция продолжает жить, пока задача не закончится.
 *
 * Вне запроса Next.js (тесты, скрипты) `after` бросает исключение — тогда
 * задача выполняется сразу, и вызывающий её дожидается.
 */
export async function afterResponse(task: () => Promise<unknown>): Promise<void> {
  try {
    after(task);
  } catch {
    await task();
  }
}
