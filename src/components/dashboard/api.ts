"use client"

const NETWORK_ERROR =
  "Не удалось связаться с сервером. Проверьте соединение и повторите."

/**
 * Отказ сервера вместе с телом ответа.
 *
 * Обычному экрану хватает текста ошибки, но форме записи мало слова «занято»:
 * в теле 409 приходит разбор конфликта и свободные окна, из которых она строит
 * кнопки. Класс наследует Error, поэтому прежние `cause.message` продолжают
 * работать без изменений.
 */
export class ApiError extends Error {
  readonly status: number
  readonly payload: unknown

  constructor(message: string, status: number, payload: unknown) {
    super(message)
    this.name = "ApiError"
    this.status = status
    this.payload = payload
  }
}

async function readError(response: Response): Promise<ApiError> {
  let payload: unknown = null
  let message = ""
  try {
    payload = await response.json()
    const body = payload as { error?: unknown }
    if (typeof body?.error === "string" && body.error) message = body.error
  } catch {
    // тело ответа не в формате JSON — используем текст по статусу
  }

  if (!message) {
    if (response.status === 404) message = "Данные не найдены."
    else if (response.status >= 500) message = "Сервер временно недоступен. Повторите позже."
    else message = "Не удалось сохранить изменения. Проверьте данные и повторите."
  }

  return new ApiError(message, response.status, payload)
}

export async function apiGet<T>(url: string, signal?: AbortSignal): Promise<T> {
  let response: Response
  try {
    response = await fetch(url, { signal, cache: "no-store" })
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") throw error
    throw new Error(NETWORK_ERROR)
  }

  if (!response.ok) throw await readError(response)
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

  if (!response.ok) throw await readError(response)
  if (response.status === 204) return undefined as T
  return (await response.json()) as T
}
