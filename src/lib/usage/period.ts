import { z } from "zod"
import type { UsagePeriod, UsagePeriodKind } from "@/lib/usage/types"

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/
const MAX_RANGE_DAYS = 366

export const usagePeriodQuerySchema = z
  .object({
    period: z.enum(["current_month", "previous_month", "custom"]).default("current_month"),
    from: z.string().regex(DATE_RE).optional(),
    to: z.string().regex(DATE_RE).optional(),
  })
  .superRefine((value, context) => {
    if (value.period === "custom" && (!value.from || !value.to)) {
      context.addIssue({
        code: "custom",
        message: "Для произвольного периода нужны даты начала и окончания.",
      })
    }
  })

interface LocalParts {
  year: number
  month: number
  day: number
  hour: number
  minute: number
  second: number
}

const formatters = new Map<string, Intl.DateTimeFormat>()

function formatter(timezone: string): Intl.DateTimeFormat {
  const cached = formatters.get(timezone)
  if (cached) return cached
  const created = new Intl.DateTimeFormat("en-CA", {
    timeZone: timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  })
  formatters.set(timezone, created)
  return created
}

export function zonedParts(date: Date, timezone: string): LocalParts {
  const values = Object.fromEntries(
    formatter(timezone)
      .formatToParts(date)
      .filter((part) => part.type !== "literal")
      .map((part) => [part.type, Number(part.value)]),
  )
  return {
    year: values.year,
    month: values.month,
    day: values.day,
    hour: values.hour,
    minute: values.minute,
    second: values.second,
  }
}

function dateString(parts: Pick<LocalParts, "year" | "month" | "day">): string {
  return `${parts.year}-${String(parts.month).padStart(2, "0")}-${String(parts.day).padStart(2, "0")}`
}

function parseDate(value: string): { year: number; month: number; day: number } {
  const [year, month, day] = value.split("-").map(Number)
  const check = new Date(Date.UTC(year, month - 1, day))
  if (
    check.getUTCFullYear() !== year ||
    check.getUTCMonth() !== month - 1 ||
    check.getUTCDate() !== day
  ) {
    throw new Error("Некорректная календарная дата.")
  }
  return { year, month, day }
}

export function addLocalDays(value: string, days: number): string {
  const { year, month, day } = parseDate(value)
  const shifted = new Date(Date.UTC(year, month - 1, day + days))
  return dateString({
    year: shifted.getUTCFullYear(),
    month: shifted.getUTCMonth() + 1,
    day: shifted.getUTCDate(),
  })
}

function monthStart(year: number, month: number): string {
  const date = new Date(Date.UTC(year, month - 1, 1))
  return dateString({
    year: date.getUTCFullYear(),
    month: date.getUTCMonth() + 1,
    day: 1,
  })
}

/** Преобразует локальную полночь IANA timezone в UTC, включая DST-переходы. */
export function localMidnightUtc(value: string, timezone: string): Date {
  const { year, month, day } = parseDate(value)
  const desired = Date.UTC(year, month - 1, day)
  let guess = desired
  for (let index = 0; index < 4; index += 1) {
    const actual = zonedParts(new Date(guess), timezone)
    const actualAsUtc = Date.UTC(
      actual.year,
      actual.month - 1,
      actual.day,
      actual.hour,
      actual.minute,
      actual.second,
    )
    const correction = desired - actualAsUtc
    guess += correction
    if (correction === 0) break
  }
  return new Date(guess)
}

function dayDistance(from: string, toInclusive: string): number {
  const start = parseDate(from)
  const end = parseDate(toInclusive)
  return Math.floor(
    (Date.UTC(end.year, end.month - 1, end.day) -
      Date.UTC(start.year, start.month - 1, start.day)) /
      86_400_000,
  ) + 1
}

function periodLabel(from: string, to: string, timezone: string): string {
  const start = localMidnightUtc(from, timezone)
  const end = localMidnightUtc(to, timezone)
  const monthOnly = from.endsWith("-01") && addLocalDays(to, 1).endsWith("-01")
  const format = new Intl.DateTimeFormat("ru-RU", {
    timeZone: timezone,
    day: monthOnly ? undefined : "numeric",
    month: "long",
    year: "numeric",
  })
  return monthOnly
    ? format.format(start)
    : `${format.format(start)} — ${format.format(end)}`
}

export function resolveUsagePeriod(
  input: { period: UsagePeriodKind; from?: string; to?: string },
  timezone: string,
  now = new Date(),
): UsagePeriod {
  // Конструктор Intl сразу валидирует IANA timezone и не позволяет незаметно
  // считать период в timezone сервера.
  formatter(timezone)
  const today = dateString(zonedParts(now, timezone))
  const todayParts = parseDate(today)
  const currentFrom = monthStart(todayParts.year, todayParts.month)
  const currentEnd = monthStart(todayParts.year, todayParts.month + 1)

  let from: string
  let endExclusive: string
  if (input.period === "current_month") {
    from = currentFrom
    endExclusive = currentEnd
  } else if (input.period === "previous_month") {
    from = monthStart(todayParts.year, todayParts.month - 1)
    endExclusive = currentFrom
  } else {
    if (!input.from || !input.to) throw new Error("Укажите даты периода.")
    parseDate(input.from)
    parseDate(input.to)
    if (input.from > input.to) throw new Error("Дата начала позже даты окончания.")
    if (dayDistance(input.from, input.to) > MAX_RANGE_DAYS) {
      throw new Error(`Период не может быть длиннее ${MAX_RANGE_DAYS} дней.`)
    }
    from = input.from
    endExclusive = addLocalDays(input.to, 1)
  }

  const to = addLocalDays(endExclusive, -1)
  return {
    kind: input.period,
    label: periodLabel(from, to, timezone),
    from,
    to,
    start: localMidnightUtc(from, timezone).toISOString(),
    endExclusive: localMidnightUtc(endExclusive, timezone).toISOString(),
    timezone,
    isCurrentMonth: from === currentFrom && endExclusive === currentEnd,
    isClosed: endExclusive <= today,
  }
}

export function localDateAt(date: Date, timezone: string): string {
  return dateString(zonedParts(date, timezone))
}

export function daysInLocalMonth(date: Date, timezone: string): number {
  const parts = zonedParts(date, timezone)
  return Number(addLocalDays(monthStart(parts.year, parts.month + 1), -1).slice(-2))
}
