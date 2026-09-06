"use client"

import { useState } from "react"
import { Plane, Plus, Trash2 } from "lucide-react"
import type { VacationPeriod } from "@/lib/types"
import { Panel } from "../ui/Panel"
import { Button, IconButton } from "../ui/Button"
import { Field, TextInput } from "../ui/Field"
import { EmptyBlock, ErrorBlock, FormMessage, LoadingRows } from "../ui/States"
import type { AsyncData } from "../hooks/useAsyncData"
import { apiSend } from "../api"
import { formatDaysCount, formatShortDate, todayIsoDate } from "../format"
import styles from "./VacationsPanel.module.css"

function daysBetween(startDate: string, endDate: string): number {
  const start = new Date(`${startDate}T12:00:00`).getTime()
  const end = new Date(`${endDate}T12:00:00`).getTime()
  return Math.round((end - start) / 86_400_000) + 1
}

export function VacationsPanel({
  vacations,
}: {
  vacations: AsyncData<VacationPeriod[]>
}) {
  const { data, error, isLoading, reload, replace } = vacations

  const [startDate, setStartDate] = useState(todayIsoDate())
  const [endDate, setEndDate] = useState(todayIsoDate())
  const [reason, setReason] = useState("")
  const [isSending, setIsSending] = useState(false)
  const [formError, setFormError] = useState<string | null>(null)
  const [savedMessage, setSavedMessage] = useState<string | null>(null)
  const [confirmId, setConfirmId] = useState<string | null>(null)
  const [deletingId, setDeletingId] = useState<string | null>(null)

  async function handleAdd() {
    if (!startDate || !endDate) {
      setFormError("Укажите дату начала и дату окончания.")
      return
    }
    if (endDate < startDate) {
      setFormError("Дата окончания раньше даты начала.")
      return
    }
    if (reason.trim().length < 2) {
      setFormError("Напишите причину: она видна только вам.")
      return
    }

    setIsSending(true)
    setFormError(null)
    setSavedMessage(null)
    try {
      const created = await apiSend<VacationPeriod>(
        "/api/dashboard/vacations",
        "POST",
        { startDate, endDate, reason: reason.trim() }
      )
      replace(
        [...(data ?? []), created].sort((a, b) =>
          a.startDate.localeCompare(b.startDate)
        )
      )
      setSavedMessage(
        `Время закрыто: ${formatShortDate(created.startDate)} — ${formatShortDate(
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
  }

  async function handleDelete(id: string) {
    setDeletingId(id)
    setFormError(null)
    setSavedMessage(null)
    try {
      await apiSend<void>(`/api/dashboard/vacations/${id}`, "DELETE")
      replace((data ?? []).filter((item) => item.id !== id))
      setConfirmId(null)
      setSavedMessage("Отпуск удален, дни снова открыты для записи.")
    } catch (cause) {
      setFormError(
        cause instanceof Error ? cause.message : "Не удалось удалить отпуск."
      )
    } finally {
      setDeletingId(null)
    }
  }

  return (
    <Panel
      title="Отпуск и длинные выходные"
      description="Закройте сразу несколько дней одним действием — например, поездку на две недели."
    >
      <div className={styles.form}>
        <Field label="Первый день" htmlFor="vacation-start">
          <TextInput
            id="vacation-start"
            type="date"
            value={startDate}
            onChange={(event) => setStartDate(event.target.value)}
          />
        </Field>

        <Field label="Последний день" htmlFor="vacation-end">
          <TextInput
            id="vacation-end"
            type="date"
            value={endDate}
            onChange={(event) => setEndDate(event.target.value)}
          />
        </Field>

        <Field
          label="Причина"
          htmlFor="vacation-reason"
          hint="Видна только вам, пациенту не отправляется"
        >
          <TextInput
            id="vacation-reason"
            value={reason}
            placeholder="Например: отпуск"
            aria-describedby="vacation-reason-hint"
            onChange={(event) => setReason(event.target.value)}
          />
        </Field>

        <div className={styles.submit}>
          <Button
            icon={<Plus size={18} aria-hidden="true" />}
            onClick={handleAdd}
            isBusy={isSending}
          >
            {isSending ? "Сохраняем…" : "Закрыть эти дни"}
          </Button>
        </div>
      </div>

      <div className={styles.status} aria-live="polite">
        {formError ? <FormMessage tone="danger">{formError}</FormMessage> : null}
        {savedMessage ? (
          <FormMessage tone="success">{savedMessage}</FormMessage>
        ) : null}
      </div>

      {error ? <ErrorBlock message={error} onRetry={reload} /> : null}
      {isLoading && !data ? (
        <LoadingRows rows={2} label="Загружаем отпуска…" />
      ) : null}

      {data && data.length === 0 ? (
        <EmptyBlock
          icon={<Plane size={22} aria-hidden="true" />}
          title="Закрытых периодов нет"
          description="Пока агент считает все рабочие дни доступными для записи."
        />
      ) : null}

      {data && data.length > 0 ? (
        <ul className={styles.list}>
          {data.map((item) => (
            <li className={styles.row} key={item.id}>
              <div className={styles.rowMain}>
                <span className={styles.range}>
                  {formatShortDate(item.startDate)} —{" "}
                  {formatShortDate(item.endDate)}
                </span>
                <span className={styles.meta}>
                  {formatDaysCount(daysBetween(item.startDate, item.endDate))} ·{" "}
                  {item.reason}
                </span>
              </div>

              {confirmId === item.id ? (
                <div className={styles.confirm}>
                  <span className={styles.confirmText}>Открыть эти дни снова?</span>
                  <Button
                    variant="danger"
                    onClick={() => handleDelete(item.id)}
                    isBusy={deletingId === item.id}
                  >
                    Удалить
                  </Button>
                  <Button variant="ghost" onClick={() => setConfirmId(null)}>
                    Отмена
                  </Button>
                </div>
              ) : (
                <IconButton
                  label={`Удалить период ${formatShortDate(
                    item.startDate
                  )} — ${formatShortDate(item.endDate)}`}
                  icon={<Trash2 size={18} aria-hidden="true" />}
                  tone="danger"
                  onClick={() => setConfirmId(item.id)}
                />
              )}
            </li>
          ))}
        </ul>
      ) : null}
    </Panel>
  )
}
