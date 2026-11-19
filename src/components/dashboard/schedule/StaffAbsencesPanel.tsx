"use client"

import { useState } from "react"
import Link from "next/link"
import { Stethoscope, Trash2, UserX } from "lucide-react"
import type { StaffAbsenceView, StaffMember } from "@/lib/types"
import { Panel } from "../ui/Panel"
import { Button, IconButton } from "../ui/Button"
import { Field, Select, TextInput } from "../ui/Field"
import { EmptyBlock, ErrorBlock, FormMessage, LoadingRows } from "../ui/States"
import type { AsyncData } from "../hooks/useAsyncData"
import { apiSend } from "../api"
import { formatDayTime, formatShortDate, todayIsoDate } from "../format"
import base from "./VacationsPanel.module.css"
import styles from "./StaffAbsencesPanel.module.css"

/**
 * «Отметить отсутствие» — врач не придёт, клиника работает.
 *
 * В отличие от отпуска клиники закрывает слоты только выбранного врача, сразу
 * показывает записи, оставшиеся без врача, и держит напоминания по ним, пока
 * администратор не перенесёт или не отменит запись.
 */
export function StaffAbsencesPanel({
  absences,
  staff,
}: {
  absences: AsyncData<StaffAbsenceView[]>
  staff: StaffMember[]
}) {
  const { data, error, isLoading, reload, replace } = absences

  const [staffId, setStaffId] = useState("")
  const [startDate, setStartDate] = useState(todayIsoDate())
  const [endDate, setEndDate] = useState(todayIsoDate())
  const [reason, setReason] = useState("")
  const [isSending, setIsSending] = useState(false)
  const [formError, setFormError] = useState<string | null>(null)
  const [savedMessage, setSavedMessage] = useState<string | null>(null)
  const [confirmId, setConfirmId] = useState<string | null>(null)
  const [deletingId, setDeletingId] = useState<string | null>(null)

  const doctors = staff.filter((item) => item.isActive)

  async function handleAdd() {
    if (!staffId) {
      setFormError("Выберите врача.")
      return
    }
    if (!startDate || !endDate || endDate < startDate) {
      setFormError("Проверьте даты: последний день не может быть раньше первого.")
      return
    }
    setIsSending(true)
    setFormError(null)
    setSavedMessage(null)
    try {
      const created = await apiSend<StaffAbsenceView>("/api/dashboard/absences", "POST", {
        staffId,
        startDate,
        endDate,
        reason: reason.trim(),
      })
      replace(
        [...(data ?? []), created].sort((a, b) => a.startDate.localeCompare(b.startDate))
      )
      setSavedMessage(
        created.affected.length > 0
          ? `Слоты ${created.staffName} закрыты. Без врача остались записи: ${created.affected.length}. Напоминания по ним приостановлены.`
          : `Слоты ${created.staffName} закрыты. Записей на эти дни нет.`
      )
      setReason("")
    } catch (cause) {
      setFormError(cause instanceof Error ? cause.message : "Не удалось отметить отсутствие.")
    } finally {
      setIsSending(false)
    }
  }

  async function handleDelete(id: string) {
    setDeletingId(id)
    setFormError(null)
    setSavedMessage(null)
    try {
      await apiSend<void>(`/api/dashboard/absences/${id}`, "DELETE")
      replace((data ?? []).filter((item) => item.id !== id))
      setConfirmId(null)
      setSavedMessage("Отсутствие снято: слоты врача открыты, напоминания возобновлены.")
    } catch (cause) {
      setFormError(cause instanceof Error ? cause.message : "Не удалось снять отсутствие.")
    } finally {
      setDeletingId(null)
    }
  }

  return (
    <Panel
      title="Отсутствие врача"
      description="Врач не придёт, остальные принимают. Закроем его слоты, покажем затронутые записи и приостановим напоминания на старое время."
    >
      <div className={`${base.form} ${styles.form}`}>
        <Field label="Врач" htmlFor="absence-staff">
          <Select
            id="absence-staff"
            value={staffId}
            onChange={(event) => setStaffId(event.target.value)}
          >
            <option value="">Выберите врача</option>
            {doctors.map((item) => (
              <option key={item.id} value={item.id}>
                {item.lastName} {item.firstName}
                {item.specialty ? ` — ${item.specialty}` : ""}
              </option>
            ))}
          </Select>
        </Field>

        <Field label="Первый день" htmlFor="absence-start">
          <TextInput
            id="absence-start"
            type="date"
            value={startDate}
            onChange={(event) => setStartDate(event.target.value)}
          />
        </Field>

        <Field label="Последний день" htmlFor="absence-end">
          <TextInput
            id="absence-end"
            type="date"
            value={endDate}
            onChange={(event) => setEndDate(event.target.value)}
          />
        </Field>

        <Field label="Причина" htmlFor="absence-reason" hint="Видна только вам">
          <TextInput
            id="absence-reason"
            value={reason}
            placeholder="Например: болезнь"
            onChange={(event) => setReason(event.target.value)}
          />
        </Field>

        <div className={base.submit}>
          <Button
            icon={<UserX size={18} aria-hidden="true" />}
            onClick={handleAdd}
            isBusy={isSending}
          >
            {isSending ? "Сохраняем…" : "Отметить отсутствие"}
          </Button>
        </div>
      </div>

      <div className={base.status} aria-live="polite">
        {formError ? <FormMessage tone="danger">{formError}</FormMessage> : null}
        {savedMessage ? <FormMessage tone="success">{savedMessage}</FormMessage> : null}
      </div>

      {error ? <ErrorBlock message={error} onRetry={reload} /> : null}
      {isLoading && !data ? <LoadingRows rows={2} label="Загружаем отсутствия…" /> : null}

      {data && data.length === 0 ? (
        <EmptyBlock
          icon={<Stethoscope size={22} aria-hidden="true" />}
          title="Отсутствий нет"
          description="Все врачи принимают по своему расписанию."
        />
      ) : null}

      {data && data.length > 0 ? (
        <ul className={base.list}>
          {data.map((item) => (
            <li className={base.row} key={item.id}>
              <div className={base.rowMain}>
                <span className={base.range}>
                  {item.staffName}: {formatShortDate(item.startDate)} —{" "}
                  {formatShortDate(item.endDate)}
                </span>
                {item.reason ? <span className={base.meta}>{item.reason}</span> : null}
              </div>

              {confirmId === item.id ? (
                <div className={base.confirm}>
                  <span className={base.confirmText}>Врач всё-таки придёт?</span>
                  <Button
                    variant="danger"
                    onClick={() => handleDelete(item.id)}
                    isBusy={deletingId === item.id}
                  >
                    Снять отсутствие
                  </Button>
                  <Button variant="ghost" onClick={() => setConfirmId(null)}>
                    Отмена
                  </Button>
                </div>
              ) : (
                <IconButton
                  label={`Снять отсутствие: ${item.staffName}, ${formatShortDate(item.startDate)}`}
                  icon={<Trash2 size={18} aria-hidden="true" />}
                  tone="danger"
                  onClick={() => setConfirmId(item.id)}
                />
              )}

              {item.affected.length > 0 ? (
                <div className={styles.affected}>
                  <span className={styles.affectedTitle}>
                    Записи без врача: {item.affected.length}
                  </span>
                  <ul className={styles.affectedList}>
                    {item.affected.map((appointment) => (
                      <li key={appointment.id}>
                        {formatDayTime(appointment.start)} · {appointment.patientName} ·{" "}
                        {appointment.serviceName}
                      </li>
                    ))}
                  </ul>
                  <span className={styles.affectedHint}>
                    Напоминания по этим записям приостановлены. Перенесите запись на другое
                    время или другому врачу, либо отмените её, и напоминание вернётся к новому
                    времени.
                  </span>
                  <Link href="/dashboard/schedule" className={styles.affectedLink}>
                    Открыть календарь для переноса
                  </Link>
                </div>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}
    </Panel>
  )
}
