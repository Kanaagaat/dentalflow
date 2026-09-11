"use client"

const NETWORK_ERROR =
  "Не удалось связаться с сервером. Проверьте соединение и повторите."

async function readError(response: Response): Promise<string> {
  try {
    const body = (await response.json()) as { error?: string }
    if (body.error) return body.error
  } catch {
    // тело ответа не в формате JSON — используем текст по статусу
  }

  if (response.status === 404) return "Данные не найдены."
  if (response.status >= 500) return "Сервер временно недоступен. Повторите позже."
  return "Не удалось сохранить изменения. Проверьте данные и повторите."
}

export async function apiGet<T>(url: string, signal?: AbortSignal): Promise<T> {
  let response: Response
  try {
    response = await fetch(url, { signal, cache: "no-store" })
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") throw error
    throw new Error(NETWORK_ERROR)
  }

  if (!response.ok) throw new Error(await readError(response))
  return (await response.json()) as T
}

export async function apiSend<T>(
  url: string,
  method: "POST" | "PUT" | "PATCH" | "DELETE",
  body?: unknown
): Promise<T> {
  let response: Response
  try {
    response = await fetch(url, {
      method,
      headers: body === undefined ? undefined : { "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    })
  } catch {
    throw new Error(NETWORK_ERROR)
  }

  if (!response.ok) throw new Error(await readError(response))
  if (response.status === 204) return undefined as T
  return (await response.json()) as T
}
