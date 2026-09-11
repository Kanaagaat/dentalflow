import type { ServicePrice } from "@/lib/types"

function plural(value: number, one: string, few: string, many: string): string {
  const mod10 = value % 10
  const mod100 = value % 100
  if (mod10 === 1 && mod100 !== 11) return one
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 10 || mod100 >= 20)) return few
  return many
}

const timeFormatter = new Intl.DateTimeFormat("ru-RU", {
  hour: "2-digit",
  minute: "2-digit",
})

const dayFormatter = new Intl.DateTimeFormat("ru-RU", {
  day: "numeric",
  month: "long",
})

const weekdayFormatter = new Intl.DateTimeFormat("ru-RU", { weekday: "short" })

function startOfDay(value: Date): number {
  return new Date(
    value.getFullYear(),
    value.getMonth(),
    value.getDate()
  ).getTime()
}

function dayDistance(value: Date, now: Date): number {
  return Math.round((startOfDay(value) - startOfDay(now)) / 86_400_000)
}

export function formatTime(iso: string): string {
  return timeFormatter.format(new Date(iso))
}

/** «Сегодня, 15:00» / «Завтра, 11:00» / «7 сентября, 10:00» */
export function formatDayTime(iso: string, now: Date = new Date()): string {
  const value = new Date(iso)
  const distance = dayDistance(value, now)
  const time = timeFormatter.format(value)

  if (distance === 0) return `Сегодня, ${time}`
  if (distance === 1) return `Завтра, ${time}`
  if (distance === -1) return `Вчера, ${time}`
  return `${dayFormatter.format(value)}, ${time}`
}

/** «Сегодня» / «Завтра» / «7 сентября, сб» — заголовок группы записей. */
export function formatDayHeading(iso: string, now: Date = new Date()): string {
  const value = new Date(iso)
  const distance = dayDistance(value, now)

  if (distance === 0) return "Сегодня"
  if (distance === 1) return "Завтра"
  if (distance === -1) return "Вчера"
  return `${dayFormatter.format(value)}, ${weekdayFormatter.format(value)}`
}

/** Ключ локальной даты «2026-09-07» для группировки. */
export function localDateKey(iso: string): string {
  const value = new Date(iso)
  const month = String(value.getMonth() + 1).padStart(2, "0")
  const day = String(value.getDate()).padStart(2, "0")
  return `${value.getFullYear()}-${month}-${day}`
}

/** «7 сентября» */
export function formatShortDate(isoDate: string): string {
  return dayFormatter.format(new Date(`${isoDate}T00:00:00`))
}

export function formatDaysCount(days: number): string {
  return `${days} ${plural(days, "день", "дня", "дней")}`
}

/** «7 сентября, пн» */
const birthDateFormatter = new Intl.DateTimeFormat("ru-RU", {
  day: "numeric",
  month: "long",
  year: "numeric",
})

/** «14 марта 1988 · 38 лет» — дата рождения с возрастом на сегодня. */
export function formatBirthDate(isoDate: string, now: Date = new Date()): string {
  const value = new Date(`${isoDate}T00:00:00`)
  if (Number.isNaN(value.getTime())) return isoDate

  let age = now.getFullYear() - value.getFullYear()
  const hadBirthday =
    now.getMonth() > value.getMonth() ||
    (now.getMonth() === value.getMonth() && now.getDate() >= value.getDate())
  if (!hadBirthday) age -= 1

  const date = birthDateFormatter.format(value)
  if (age < 0 || age > 120) return date
  return `${date} · ${age} ${plural(age, "год", "года", "лет")}`
}

export function formatVisitsCount(count: number): string {
  return `${count} ${plural(count, "запись", "записи", "записей")}`
}

export function formatDateLabel(isoDate: string): string {
  const value = new Date(`${isoDate}T00:00:00`)
  return `${dayFormatter.format(value)}, ${weekdayFormatter.format(value)}`
}

export function formatRelativeTime(iso: string, now: Date = new Date()): string {
  const diffMinutes = Math.round((now.getTime() - new Date(iso).getTime()) / 60_000)

  if (diffMinutes < 1) return "только что"
  if (diffMinutes < 60) {
    return `${diffMinutes} ${plural(diffMinutes, "минуту", "минуты", "минут")} назад`
  }

  const diffHours = Math.floor(diffMinutes / 60)
  if (diffHours < 24) {
    return `${diffHours} ${plural(diffHours, "час", "часа", "часов")} назад`
  }

  const diffDays = Math.floor(diffHours / 24)
  if (diffDays === 1) return "вчера"
  return `${diffDays} ${plural(diffDays, "день", "дня", "дней")} назад`
}

export function formatWaiting(minutes: number): string {
  if (minutes < 60) {
    return `${minutes} ${plural(minutes, "минута", "минуты", "минут")}`
  }

  const hours = Math.floor(minutes / 60)
  const rest = minutes % 60
  const hoursLabel = `${hours} ${plural(hours, "час", "часа", "часов")}`
  return rest ? `${hoursLabel} ${rest} мин` : hoursLabel
}

export function formatDuration(minutes: number): string {
  if (minutes <= 0) return "—"
  if (minutes < 60) return `${minutes} мин`

  const hours = Math.floor(minutes / 60)
  const rest = minutes % 60
  const hoursLabel = `${hours} ${plural(hours, "час", "часа", "часов")}`
  return rest ? `${hoursLabel} ${rest} мин` : hoursLabel
}

const CURRENCY_SYMBOL: Record<string, string> = {
  KZT: "₸",
  RUB: "₽",
  USD: "$",
  EUR: "€",
}

function formatAmount(amount: number, currency: string): string {
  const value = new Intl.NumberFormat("ru-RU", {
    maximumFractionDigits: 0,
  }).format(amount)
  return `${value} ${CURRENCY_SYMBOL[currency] ?? currency}`
}

export function formatPrice(price: ServicePrice): string {
  if (price.type === "fixed") {
    return price.amount === null
      ? "Цена не указана"
      : formatAmount(price.amount, price.currency)
  }

  if (price.minAmount === null && price.maxAmount === null) {
    return "Цена не указана"
  }
  if (price.minAmount !== null && price.maxAmount === null) {
    return `от ${formatAmount(price.minAmount, price.currency)}`
  }
  if (price.minAmount === null && price.maxAmount !== null) {
    return `до ${formatAmount(price.maxAmount, price.currency)}`
  }

  return `${formatAmount(price.minAmount as number, price.currency)} — ${formatAmount(
    price.maxAmount as number,
    price.currency
  )}`
}

export function todayIsoDate(): string {
  const now = new Date()
  const month = String(now.getMonth() + 1).padStart(2, "0")
  const day = String(now.getDate()).padStart(2, "0")
  return `${now.getFullYear()}-${month}-${day}`
}
