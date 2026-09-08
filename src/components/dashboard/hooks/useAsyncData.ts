"use client"

import { useCallback, useEffect, useState } from "react"
import { apiGet } from "../api"

export interface AsyncData<T> {
  data: T | null
  error: string | null
  isLoading: boolean
  reload: () => void
  replace: (value: T) => void
}

/**
 * Передайте `null` вместо адреса, чтобы отложить запрос.
 *
 * `refreshMs` включает фоновое обновление: переписка в WhatsApp приходит в
 * любой момент, и без него администратор видел новое сообщение пациента только
 * после перезагрузки страницы. Фоновый запрос идёт молча — без спиннера и без
 * очистки данных при сетевой ошибке, иначе открытый диалог мигал бы каждые
 * несколько секунд.
 */
export function useAsyncData<T>(url: string | null, refreshMs = 0): AsyncData<T> {
  const [data, setData] = useState<T | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [isLoading, setIsLoading] = useState(url !== null)
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    if (url === null) {
      setData(null)
      setError(null)
      setIsLoading(false)
      return
    }

    const controller = new AbortController()
    setIsLoading(true)

    apiGet<T>(url, controller.signal)
      .then((value) => {
        setData(value)
        setError(null)
      })
      .catch((cause: unknown) => {
        if (cause instanceof DOMException && cause.name === "AbortError") return
        setError(
          cause instanceof Error ? cause.message : "Неизвестная ошибка загрузки."
        )
        setData(null)
      })
      .finally(() => {
        if (!controller.signal.aborted) setIsLoading(false)
      })

    return () => controller.abort()
  }, [url, attempt])

  useEffect(() => {
    if (url === null || refreshMs <= 0) return

    const controller = new AbortController()
    const timer = setInterval(() => {
      // Вкладка в фоне ничего не показывает: запросы в это время только жгут
      // лимиты Vercel и соединения базы.
      if (document.visibilityState !== "visible") return
      apiGet<T>(url, controller.signal)
        .then((value) => {
          setData(value)
          setError(null)
        })
        .catch(() => {
          // Разрыв связи на секунду не должен стирать открытую переписку:
          // следующая попытка через refreshMs.
        })
    }, refreshMs)

    return () => {
      controller.abort()
      clearInterval(timer)
    }
  }, [url, refreshMs])

  const reload = useCallback(() => setAttempt((value) => value + 1), [])

  return { data, error, isLoading, reload, replace: setData }
}

export function useDebouncedValue<T>(value: T, delayMs = 300): T {
  const [debounced, setDebounced] = useState(value)

  useEffect(() => {
    const timer = setTimeout(() => setDebounced(value), delayMs)
    return () => clearTimeout(timer)
  }, [value, delayMs])

  return debounced
}
