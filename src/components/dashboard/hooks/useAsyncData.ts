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

/** Передайте `null` вместо адреса, чтобы отложить запрос. */
export function useAsyncData<T>(url: string | null): AsyncData<T> {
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
