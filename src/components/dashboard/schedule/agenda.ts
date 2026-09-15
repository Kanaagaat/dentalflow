import type {
  Appointment,
  AvailabilityException,
  AvailabilityRule,
  VacationPeriod,
  Weekday,
} from "@/lib/types"
import { formatShortDate } from "../format"

/**
 * Агенда дня — список приёмов по времени вместо сетки по врачам.
 *
 * На телефоне сетка не читается: колонка врача шириной 200 px не помещается
 * рядом с колонкой времени, а получасовая полоса высотой 44 px показывает
 * полдня. Агенда даёт те же приёмы списком — плюс дырки между ними, ради
 * которых администратор чаще всего и открывает расписание у стойки.
 *
 * Логика лежит отдельно от компонента: свободные окна считаются из рабочих
 * интервалов, перерывов и исключений, и это единственное место в календаре,
 * где клиент рассуждает о расписании сам.
 */

export interface AgendaSpan {
  /** Минуты от полуночи. */
  start: number
  end: number
}

export type AgendaRow =
  | { kind: "appointment"; start: number; end: number; appointment: Appointment }
  | { kind: "free"; start: number; end: number }
  | { kind: "break"; start: number; end: number; label: string }

export interface AgendaDay {
  rows: AgendaRow[]
  /** Клиника сегодня не работает: выходной по расписанию или разовое исключение. */
  isDayOff: boolean
  /** «Анна в отпуске 19–26 сентября» — показывается над списком. */
  vacationNote: string | null
}

/** Свободное окно короче этого не предлагаем: в него не помещается ни один приём. */
const MIN_FREE_MINUTES = 15

export function timeToMinutes(value: string): number {
  const [hours, minutes] = value.split(":").map(Number)
  return (hours || 0) * 60 + (minutes || 0)
}

export function minutesToTime(value: number): string {
  const hours = Math.floor(value / 60)
  const minutes = value % 60
  return `${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}`
}

/** ISO-8601: понедельник — 1, воскресенье — 7 (Date.getDay() отдаёт 0). */
export function weekdayOf(isoDate: string): Weekday {
  const [year, month, day] = isoDate.split("-").map(Number)
  const weekday = new Date(year, month - 1, day, 12).getDay()
  return (weekday === 0 ? 7 : weekday) as Weekday
}

function minutesInDay(iso: string): number {
  const value = new Date(iso)
  return value.getHours() * 60 + value.getMinutes()
}

function mergeSpans(spans: AgendaSpan[]): AgendaSpan[] {
  const sorted = [...spans].sort((left, right) => left.start - right.start)
  const merged: AgendaSpan[] = []
  for (const span of sorted) {
    if (span.end <= span.start) continue
    const last = merged.at(-1)
    if (last && span.start <= last.end) {
      last.end = Math.max(last.end, span.end)
      continue
    }
    merged.push({ ...span })
  }
  return merged
}

/** Рабочие интервалы минус занятое время — то, что можно предложить пациенту. */
export function subtractSpans(base: AgendaSpan[], busy: AgendaSpan[]): AgendaSpan[] {
  const blocked = mergeSpans(busy)
  const free: AgendaSpan[] = []

  for (const interval of mergeSpans(base)) {
    let cursor = interval.start
    for (const block of blocked) {
      if (block.end <= cursor) continue
      if (block.start >= interval.end) break
      if (block.start > cursor) free.push({ start: cursor, end: Math.min(block.start, interval.end) })
      cursor = Math.max(cursor, block.end)
      if (cursor >= interval.end) break
    }
    if (cursor < interval.end) free.push({ start: cursor, end: interval.end })
  }

  return free.filter((span) => span.end - span.start >= MIN_FREE_MINUTES)
}

function coversDate(period: { startDate: string; endDate: string }, isoDate: string): boolean {
  return period.startDate <= isoDate && isoDate <= period.endDate
}

/**
 * Перерывы и разовые блокировки дня — отдельно от агенды: сетка по врачам
 * штрихует ими те же полосы, и если бы у экранов были свои списки, перерыв
 * мог бы существовать в одном представлении и отсутствовать в другом.
 */
export function dayBreaks({
  date,
  rules,
  exceptions,
}: {
  date: string
  rules: AvailabilityRule[] | null
  exceptions: AvailabilityException[]
}): Array<{ kind: "break"; start: number; end: number; label: string }> {
  const rule = (rules ?? []).find((item) => item.weekday === weekdayOf(date)) ?? null
  const dayExceptions = exceptions.filter((item) => item.date === date)

  return [
    ...(rule?.isWorkingDay ? rule.breaks.map((range) => ({ range, label: "перерыв" })) : []),
    ...dayExceptions
      .filter((item) => item.type === "time_block" && item.range)
      .map((item) => ({
        range: item.range as { start: string; end: string },
        label: item.reason.trim() || "занято",
      })),
  ].map(({ range, label }) => ({
    kind: "break" as const,
    start: timeToMinutes(range.start),
    end: timeToMinutes(range.end),
    label,
  }))
}

export function buildAgendaDay({
  date,
  appointments,
  rules,
  exceptions,
  vacations,
}: {
  date: string
  appointments: Appointment[]
  rules: AvailabilityRule[] | null
  exceptions: AvailabilityException[]
  vacations: VacationPeriod[]
}): AgendaDay {
  const dayExceptions = exceptions.filter((item) => item.date === date)
  const rule = (rules ?? []).find((item) => item.weekday === weekdayOf(date)) ?? null

  const hasDayOffException = dayExceptions.some((item) => item.type === "day_off")
  const isDayOff = hasDayOffException || (rule !== null && !rule.isWorkingDay)

  // Часы приёма: недельное расписание плюс разовые «дополнительные часы».
  // Правил может не быть вовсе (расписание ещё не загрузилось) — тогда
  // свободные окна не выдумываем и показываем только приёмы.
  const intervals: AgendaSpan[] = isDayOff
    ? []
    : [
        ...(rule?.isWorkingDay ? rule.intervals : []),
        ...dayExceptions
          .filter((item) => item.type === "extra_hours" && item.range)
          .map((item) => item.range as { start: string; end: string }),
      ].map((range) => ({
        start: timeToMinutes(range.start),
        end: timeToMinutes(range.end),
      }))

  const breaks: AgendaRow[] = dayBreaks({ date, rules, exceptions })

  // Отменённая запись время не держит: администратор должен видеть окно как
  // свободное, иначе он не предложит его следующему позвонившему.
  const active = appointments.filter((item) => item.status !== "cancelled")

  const busy: AgendaSpan[] = [
    ...active.map((item) => ({
      start: minutesInDay(item.start),
      end: minutesInDay(item.end),
    })),
    ...breaks.map((item) => ({ start: item.start, end: item.end })),
  ]

  const rows: AgendaRow[] = [
    ...appointments.map((appointment) => ({
      kind: "appointment" as const,
      start: minutesInDay(appointment.start),
      end: minutesInDay(appointment.end),
      appointment,
    })),
    ...breaks,
    ...subtractSpans(intervals, busy).map((span) => ({ kind: "free" as const, ...span })),
  ].sort((left, right) => left.start - right.start || left.end - right.end)

  const vacation = vacations.find((item) => coversDate(item, date))

  return {
    rows,
    isDayOff,
    vacationNote: vacation
      ? `${vacation.reason.trim() || "Отпуск"}: ${formatShortDate(vacation.startDate)} — ${formatShortDate(vacation.endDate)}`
      : null,
  }
}
