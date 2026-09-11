"use client"

import { useEffect, useRef, useState } from "react"
import { ChevronLeft, ChevronRight } from "lucide-react"
import type {
  AvailabilityException,
  AvailabilityRule,
  VacationPeriod,
  Weekday,
} from "@/lib/types"
import { IconButton } from "../ui/Button"
import { Button } from "../ui/Button"
import { localDateKey } from "../format"
import styles from "./MonthCalendar.module.css"

const WEEKDAY_SHORT = ["Пн", "Вт", "Ср", "Чт", "Пт", "Сб", "Вс"]
const WEEKDAY_FULL = [
  "понедельник",
  "вторник",
  "среда",
  "четверг",
  "пятница",
  "суббота",
  "воскресенье",
]

const monthFormatter = new Intl.DateTimeFormat("ru-RU", { month: "long" })

const dayFormatter = new Intl.DateTimeFormat("ru-RU", {
  day: "numeric",
  month: "long",
})

function capitalize(value: string): string {
  return value.charAt(0).toUpperCase() + value.slice(1)
}

/** Понедельник = 1 … воскресенье = 7 */
function isoWeekday(date: Date): Weekday {
  const day = date.getDay()
  return (day === 0 ? 7 : day) as Weekday
}

function addDays(date: Date, amount: number): Date {
  const next = new Date(date)
  next.setDate(next.getDate() + amount)
  return next
}

function startOfMonth(date: Date): Date {
  return new Date(date.getFullYear(), date.getMonth(), 1)
}

function buildGrid(month: Date): Date[] {
  const first = startOfMonth(month)
  const start = addDays(first, -(isoWeekday(first) - 1))
  return Array.from({ length: 42 }, (_, index) => addDays(start, index))
}

export function MonthCalendar({
  appointmentsByDate,
  exceptionsByDate,
  vacations,
  rules,
  selectedDate,
  onSelect,
}: {
  appointmentsByDate: Map<string, number>
  exceptionsByDate: Map<string, AvailabilityException[]>
  vacations: VacationPeriod[]
  rules: AvailabilityRule[] | null
  selectedDate: string | null
  onSelect: (date: string | null) => void
}) {
  const vacationAt = (key: string) =>
    vacations.find((item) => key >= item.startDate && key <= item.endDate)
  const today = new Date()
  const todayKey = localDateKey(today.toISOString())

  const [month, setMonth] = useState(() =>
    startOfMonth(selectedDate ? new Date(`${selectedDate}T00:00:00`) : today)
  )
  const [focusKey, setFocusKey] = useState(selectedDate ?? todayKey)

  const cellRefs = useRef(new Map<string, HTMLButtonElement>())
  const shouldFocus = useRef(false)

  useEffect(() => {
    if (!shouldFocus.current) return
    shouldFocus.current = false
    cellRefs.current.get(focusKey)?.focus()
  }, [focusKey])

  const days = buildGrid(month)

  function moveFocus(from: string, amount: number) {
    const next = addDays(new Date(`${from}T00:00:00`), amount)
    const nextKey = localDateKey(next.toISOString())
    shouldFocus.current = true
    setFocusKey(nextKey)
    if (
      next.getMonth() !== month.getMonth() ||
      next.getFullYear() !== month.getFullYear()
    ) {
      setMonth(startOfMonth(next))
    }
  }

  function handleKeyDown(event: React.KeyboardEvent<HTMLDivElement>) {
    const steps: Record<string, number> = {
      ArrowLeft: -1,
      ArrowRight: 1,
      ArrowUp: -7,
      ArrowDown: 7,
    }
    const step = steps[event.key]
    if (step !== undefined) {
      event.preventDefault()
      moveFocus(focusKey, step)
      return
    }

    if (event.key === "Home" || event.key === "End") {
      event.preventDefault()
      const current = new Date(`${focusKey}T00:00:00`)
      const offset =
        event.key === "Home"
          ? -(isoWeekday(current) - 1)
          : 7 - isoWeekday(current)
      moveFocus(focusKey, offset)
    }
  }

  function describe(date: Date, key: string): string {
    const parts = [`${dayFormatter.format(date)}, ${WEEKDAY_FULL[isoWeekday(date) - 1]}`]

    const count = appointmentsByDate.get(key) ?? 0
    parts.push(count > 0 ? `записей: ${count}` : "записей нет")

    const vacation = vacationAt(key)
    if (vacation) parts.push(`закрыто: ${vacation.reason}`)

    const exceptions = exceptionsByDate.get(key) ?? []
    if (exceptions.some((item) => item.type === "day_off")) parts.push("выходной")
    if (exceptions.some((item) => item.type === "time_block"))
      parts.push("есть блокировка времени")
    if (exceptions.some((item) => item.type === "extra_hours"))
      parts.push("дополнительные часы")

    const rule = rules?.find((item) => item.weekday === isoWeekday(date))
    if (rule && !rule.isWorkingDay) parts.push("нерабочий день")

    if (key === selectedDate) parts.push("выбран")
    return parts.join(", ")
  }

  return (
    <div className={styles.calendar}>
      <div className={styles.header}>
        <IconButton
          label="Предыдущий месяц"
          icon={<ChevronLeft size={18} aria-hidden="true" />}
          onClick={() => setMonth(new Date(month.getFullYear(), month.getMonth() - 1, 1))}
        />
        <h3 className={styles.monthName} aria-live="polite">
          {capitalize(monthFormatter.format(month))} {month.getFullYear()}
        </h3>
        <IconButton
          label="Следующий месяц"
          icon={<ChevronRight size={18} aria-hidden="true" />}
          onClick={() => setMonth(new Date(month.getFullYear(), month.getMonth() + 1, 1))}
        />
      </div>

      <div
        className={styles.grid}
        role="grid"
        aria-label="Календарь записей и блокировок"
        onKeyDown={handleKeyDown}
      >
        <div className={styles.week} role="row">
          {WEEKDAY_SHORT.map((label, index) => (
            <span
              key={label}
              role="columnheader"
              className={styles.weekday}
              aria-label={WEEKDAY_FULL[index]}
            >
              {label}
            </span>
          ))}
        </div>

        {Array.from({ length: 6 }, (_, week) => (
          <div className={styles.week} role="row" key={week}>
            {days.slice(week * 7, week * 7 + 7).map((date) => {
              const key = localDateKey(date.toISOString())
              const count = appointmentsByDate.get(key) ?? 0
              const exceptions = exceptionsByDate.get(key) ?? []
              const rule = rules?.find((item) => item.weekday === isoWeekday(date))
              const isDayOff =
                exceptions.some((item) => item.type === "day_off") ||
                Boolean(vacationAt(key)) ||
                (rule ? !rule.isWorkingDay : false)
              const hasBlock = exceptions.some(
                (item) => item.type === "time_block" || item.type === "extra_hours"
              )
              const isOtherMonth = date.getMonth() !== month.getMonth()

              const classes = [styles.day]
              if (isOtherMonth) classes.push(styles.dayOtherMonth)
              if (isDayOff) classes.push(styles.dayOff)
              if (key === todayKey) classes.push(styles.dayToday)
              if (key === selectedDate) classes.push(styles.daySelected)

              return (
                <div role="gridcell" key={key} className={styles.cell}>
                  <button
                    type="button"
                    ref={(node) => {
                      if (node) cellRefs.current.set(key, node)
                      else cellRefs.current.delete(key)
                    }}
                    className={classes.join(" ")}
                    tabIndex={key === focusKey ? 0 : -1}
                    aria-label={describe(date, key)}
                    aria-pressed={key === selectedDate}
                    onFocus={() => setFocusKey(key)}
                    onClick={() => onSelect(key === selectedDate ? null : key)}
                  >
                    <span className={styles.dayNumber}>{date.getDate()}</span>
                    <span className={styles.marks} aria-hidden="true">
                      {count > 0 ? (
                        <span className={styles.count}>{count}</span>
                      ) : null}
                      {hasBlock ? <span className={styles.block} /> : null}
                    </span>
                  </button>
                </div>
              )
            })}
          </div>
        ))}
      </div>

      <div className={styles.footer}>
        <p className={styles.legend}>
          Число в дне — количество записей. Зачеркнутая дата — нерабочий день или
          отпуск, точка — блокировка либо дополнительные часы.
        </p>
        {selectedDate ? (
          <Button variant="ghost" onClick={() => onSelect(null)}>
            Показать все дни
          </Button>
        ) : null}
      </div>
    </div>
  )
}
