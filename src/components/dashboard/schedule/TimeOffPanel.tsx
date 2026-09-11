"use client"

import { useState } from "react"
import { CalendarOff, Plus, Trash2 } from "lucide-react"
import type {
  AvailabilityException,
  ExceptionType,
  VacationPeriod,
} from "@/lib/types"
import { Panel } from "../ui/Panel"
import { Button, IconButton } from "../ui/Button"
import { Field, Select, TextInput } from "../ui/Field"
import { StatusBadge } from "../ui/StatusBadge"
import { EmptyBlock, ErrorBlock, FormMessage, LoadingRows } from "../ui/States"
import type { AsyncData } from "../hooks/useAsyncData"
import { apiSend } from "../api"
import { EXCEPTION_TYPE_LABEL } from "../labels"
import { formatDaysCount, formatShortDate, todayIsoDate } from "../format"
import styles from "./TimeOffPanel.module.css"

type TimeOffKind = "vacation" | ExceptionType

const KIND_LABEL: Record<TimeOffKind, string> = {
  vacation: "Отпуск (несколько дней)",
  day_off: EXCEPTION_TYPE_LABEL.day_off,
  time_block: EXCEPTION_TYPE_LABEL.time_block,
  extra_hours: EXCEPTION_TYPE_LABEL.extra_hours,
}

const KIND_ORDER: TimeOffKind[] = [
  "vacation",
  "day_off",
  "time_block",
  "extra_hours",
]

interface TimeOffRow {
  id: string
  kind: TimeOffKind
  startDate: string
  endDate: string
  time: string | null
  reason: string
}

function daysBetween(startDate: string, endDate: string): number {
  const start = new Date(`${startDate}T12:00:00`).getTime()
  const end = new Date(`${endDate}T12:00:00`).getTime()
  return Math.round((end - start) / 86_400_000) + 1
}

function buildRows(
  exceptions: AvailabilityException[],
  vacations: VacationPeriod[]
): TimeOffRow[] {
  const vacationRows: TimeOffRow[] = vacations.map((item) => ({
    id: item.id,
    kind: "vacation",
    startDate: item.startDate,
    endDate: item.endDate,
    time: null,
    reason: item.reason,
  }))

  // Если ядро начнёт разворачивать отпуск в day_off по дням, эти дни уже
  // показаны строкой отпуска — не дублируем их в списке.
  const coveredByVacation = (date: string) =>
    vacations.some((item) => date >= item.startDate && date <= item.endDate)

  const exceptionRows: TimeOffRow[] = exceptions
    .filter((item) => !(item.type === "day_off" && coveredByVacation(item.date)))
    .map((item) => ({
      id: item.id,
      kind: item.type,
      startDate: item.date,
      endDate: item.date,
      time: item.range ? `${item.range.start}–${item.range.end}` : null,
      reason: item.reason,
    }))

  return [...vacationRows, ...exceptionRows].sort((a, b) =>
    a.startDate.localeCompare(b.startDate)
  )
}

export function TimeOffPanel({
  exceptions,
  vacations,
  onExceptionAdd,
  onExceptionDelete,
}: {
  exceptions: AvailabilityException[]
  vacations: AsyncData<VacationPeriod[]>
  onExceptionAdd: (exception: AvailabilityException) => void
  onExceptionDelete: (id: string) => void
}) {
  const [kind, setKind] = useState<TimeOffKind>("vacation")
  const [startDate, setStartDate] = useState(todayIsoDate())
  const [endDate, setEndDate] = useState(todayIsoDate())
  const [start, setStart] = useState("15:00")
  const [end, setEnd] = useState("17:00")
  const [reason, setReason] = useState("")

  const [isSending, setIsSending] = useState(false)
  const [formError, setFormError] = useState<string | null>(null)
  const [savedMessage, setSavedMessage] = useState<string | null>(null)
  const [confirmId, setConfirmId] = useState<string | null>(null)
  const [deletingId, setDeletingId] = useState<string | null>(null)

  const needsTime = kind === "time_block" || kind === "extra_hours"
  const rows = buildRows(exceptions, vacations.data ?? [])

  async function handleAdd() {
    setFormError(null)
    setSavedMessage(null)

    if (kind === "vacation") {
      if (endDate < startDate) {
        setFormError("Дата окончания раньше даты начала.")
        return
      }
      if (reason.trim().length < 2) {
        setFormError("Напишите причину: она видна только вам.")
        return
      }

      setIsSending(true)
      try {
        const created = await apiSend<VacationPeriod>(
          "/api/dashboard/vacations",
          "POST",
          { startDate, endDate, reason: reason.trim() }
        )
        vacations.replace(
          [...(vacations.data ?? []), created].sort((a, b) =>
            a.startDate.localeCompare(b.startDate)
          )
        )
        setSavedMessage(
          `Закрыто: ${formatShortDate(created.startDate)} — ${formatShortDate(
            created.endDate
          )}. Агент не предложит эти дни.`
        )
        setReason("")
      } catch (cause) {
        setFormError(
          cause instanceof Error ? cause.message : "Не удалось сохранить отпуск."
        )
      } finally {
        setIsSending(false)
      }
      return
    }

    if (needsTime && start >= end) {
      setFormError("Время начала должно быть раньше времени окончания.")
      return
    }

    setIsSending(true)
    try {
      const created = await apiSend<AvailabilityException>(
        "/api/dashboard/schedule/exceptions",
        "POST",
        {
          date: startDate,
          type: kind,
          range: needsTime ? { start, end } : null,
          reason: reason.trim(),
        }
      )
      onExceptionAdd(created)
      setSavedMessage(
        `${KIND_LABEL[kind]}: ${formatShortDate(created.date)} сохранено.`
      )
      setReason("")
    } catch (cause) {
      setFormError(
        cause instanceof Error ? cause.message : "Не удалось сохранить изменение."
      )
    } finally {
      setIsSending(false)
    }
  }

  async function handleDelete(row: TimeOffRow) {
    setDeletingId(row.id)
    setFormError(null)
    setSavedMessage(null)
    try {
      if (row.kind === "vacation") {
        await apiSend<void>(`/api/dashboard/vacations/${row.id}`, "DELETE")
        vacations.replace(
          (vacations.data ?? []).filter((item) => item.id !== row.id)
        )
      } else {
        await apiSend<void>(
          `/api/dashboard/schedule/exceptions/${row.id}`,
          "DELETE"
        )
        onExceptionDelete(row.id)
      }
      setConfirmId(null)
      setSavedMessage("Удалено, время снова открыто для записи.")
    } catch (cause) {
      setFormError(
        cause instanceof Error ? cause.message : "Не удалось удалить."
      )
    } finally {
      setDeletingId(null)
    }
  }

  return (
    <Panel
      title="Когда клиника не принимает"
      description="Отпуск, выходные, блокировки и дополнительные часы — одним списком."
    >
      <div className={styles.form}>
        <Field label="Что добавить" htmlFor="timeoff-kind">
          <Select
            id="timeoff-kind"
            value={kind}
            onChange={(event) => setKind(event.target.value as TimeOffKind)}
          >
            {KIND_ORDER.map((value) => (
              <option key={value} value={value}>
                {KIND_LABEL[value]}
              </option>
            ))}
          </Select>
        </Field>

        <Field
          label={kind === "vacation" ? "Первый день" : "Дата"}
          htmlFor="timeoff-start-date"
        >
          <TextInput
            id="timeoff-start-date"
            type="date"
            value={startDate}
            onChange={(event) => setStartDate(event.target.value)}
          />
        </Field>

        {kind === "vacation" ? (
          <Field label="Последний день" htmlFor="timeoff-end-date">
            <TextInput
              id="timeoff-end-date"
              type="date"
              value={endDate}
              onChange={(event) => setEndDate(event.target.value)}
            />
          </Field>
        ) : null}

        {needsTime ? (
          <>
            <Field label="Начало" htmlFor="timeoff-start">
              <TextInput
                id="timeoff-start"
                type="time"
                step={900}
                value={start}
                onChange={(event) => setStart(event.target.value)}
              />
            </Field>
            <Field label="Окончание" htmlFor="timeoff-end">
              <TextInput
                id="timeoff-end"
                type="time"
                step={900}
                value={end}
                onChange={(event) => setEnd(event.target.value)}
              />
            </Field>
          </>
        ) : null}

        <Field
          label="Причина"
          htmlFor="timeoff-reason"
          hint="Видна только вам, пациенту не отправляется"
        >
          <TextInput
            id="timeoff-reason"
            value={reason}
            placeholder="Например: отпуск"
            aria-describedby="timeoff-reason-hint"
            onChange={(event) => setReason(event.target.value)}
          />
        </Field>

        <div className={styles.submit}>
          <Button
            icon={<Plus size={18} aria-hidden="true" />}
            onClick={handleAdd}
            isBusy={isSending}
          >
            {isSending ? "Сохраняем…" : "Добавить"}
          </Button>
        </div>
      </div>

      <div className={styles.status} aria-live="polite">
        {formError ? <FormMessage tone="danger">{formError}</FormMessage> : null}
        {savedMessage ? (
          <FormMessage tone="success">{savedMessage}</FormMessage>
        ) : null}
      </div>

      {vacations.error ? (
        <ErrorBlock message={vacations.error} onRetry={vacations.reload} />
      ) : null}
      {vacations.isLoading && !vacations.data ? (
        <LoadingRows rows={2} label="Загружаем закрытые дни…" />
      ) : null}

      {rows.length === 0 && !vacations.isLoading ? (
        <EmptyBlock
          icon={<CalendarOff size={22} aria-hidden="true" />}
          title="Ничего не закрыто"
          description="Агент считает все рабочие часы доступными для записи."
        />
      ) : null}

      {rows.length > 0 ? (
        <ul className={styles.list}>
          {rows.map((row) => (
            <li className={styles.row} key={`${row.kind}-${row.id}`}>
              <div className={styles.rowMain}>
                <span className={styles.range}>
                  {row.startDate === row.endDate
                    ? formatShortDate(row.startDate)
                    : `${formatShortDate(row.startDate)} — ${formatShortDate(
                        row.endDate
                      )}`}
                </span>
                <div className={styles.meta}>
                  <StatusBadge
                    tone={row.kind === "extra_hours" ? "accent" : "warning"}
                  >
                    {row.kind === "vacation" ? "Отпуск" : KIND_LABEL[row.kind]}
                  </StatusBadge>
                  <span className={styles.metaText}>
                    {row.time
                      ? row.time
                      : row.startDate === row.endDate
                        ? "весь день"
                        : formatDaysCount(
                            daysBetween(row.startDate, row.endDate)
                          )}
                  </span>
                </div>
                {row.reason ? (
                  <span className={styles.reason}>{row.reason}</span>
                ) : null}
              </div>

              {confirmId === row.id ? (
                <div className={styles.confirm}>
                  <span className={styles.confirmText}>
                    Открыть это время снова?
                  </span>
                  <Button
                    variant="danger"
                    onClick={() => handleDelete(row)}
                    isBusy={deletingId === row.id}
                  >
                    Удалить
                  </Button>
                  <Button variant="ghost" onClick={() => setConfirmId(null)}>
                    Отмена
                  </Button>
                </div>
              ) : (
                <IconButton
                  label={`Удалить: ${
                    row.kind === "vacation" ? "отпуск" : KIND_LABEL[row.kind]
                  }, ${formatShortDate(row.startDate)}`}
                  icon={<Trash2 size={18} aria-hidden="true" />}
                  tone="danger"
                  onClick={() => setConfirmId(row.id)}
                />
              )}
            </li>
          ))}
        </ul>
      ) : null}
    </Panel>
  )
}
