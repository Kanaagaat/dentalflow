"use client"

import { useState } from "react"
import { CalendarClock, Pencil, List, Plus, Table } from "lucide-react"
import type {
  Appointment,
  AvailabilityException,
  AvailabilityRule,
  VacationPeriod,
} from "@/lib/types"
import { Panel } from "../ui/Panel"
import { Button } from "../ui/Button"
import { StatusBadge } from "../ui/StatusBadge"
import { EmptyBlock, ErrorBlock, LoadingRows } from "../ui/States"
import { useAsyncData } from "../hooks/useAsyncData"
import { apiSend } from "../api"
import {
  APPOINTMENT_SOURCE_LABEL,
  APPOINTMENT_STATUS_LABEL,
  APPOINTMENT_STATUS_TONE,
  REMINDER_STATUS_LABEL,
  REMINDER_STATUS_TONE,
} from "../labels"
import {
  formatDateLabel,
  formatDayHeading,
  formatTime,
  localDateKey,
} from "../format"
import { MonthCalendar } from "./MonthCalendar"
import { NewAppointmentForm } from "./NewAppointmentForm"
import styles from "./AppointmentsPanel.module.css"

type ViewMode = "table" | "list"

function byStart(a: Appointment, b: Appointment): number {
  return a.start.localeCompare(b.start)
}

function Reminder({ appointment }: { appointment: Appointment }) {
  if (!appointment.reminderStatus) {
    return <span className={styles.noteEmpty}>Нет данных</span>
  }

  return (
    <StatusBadge tone={REMINDER_STATUS_TONE[appointment.reminderStatus]}>
      {REMINDER_STATUS_LABEL[appointment.reminderStatus]}
    </StatusBadge>
  )
}

function AppointmentStatus({ appointment }: { appointment: Appointment }) {
  return (
    <span className={styles.statusBadges}>
      <StatusBadge tone={APPOINTMENT_STATUS_TONE[appointment.status]}>
        {APPOINTMENT_STATUS_LABEL[appointment.status]}
      </StatusBadge>
      {appointment.rescheduledAt ? (
        <StatusBadge tone="accent">Перенесена</StatusBadge>
      ) : null}
    </span>
  )
}

function AppointmentNote({
  appointment,
  onSaved,
}: {
  appointment: Appointment
  onSaved: (appointment: Appointment) => void
}) {
  const [isEditing, setIsEditing] = useState(false)
  const [draft, setDraft] = useState(appointment.notes ?? "")
  const [isSaving, setIsSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function save() {
    setIsSaving(true)
    setError(null)
    try {
      const updated = await apiSend<Appointment>(
        `/api/dashboard/appointments/${appointment.id}`,
        "PATCH",
        { notes: draft.trim() || null }
      )
      onSaved(updated)
      setIsEditing(false)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Не удалось сохранить заметку.")
    } finally {
      setIsSaving(false)
    }
  }

  if (!isEditing) {
    return (
      <div className={styles.noteDisplay}>
        <span className={appointment.notes ? styles.note : styles.noteEmpty}>
          {appointment.notes || "Без заметки"}
        </span>
        <button
          type="button"
          className={styles.noteEditButton}
          onClick={() => {
            setDraft(appointment.notes ?? "")
            setError(null)
            setIsEditing(true)
          }}
        >
          <Pencil size={14} aria-hidden="true" />
          Изменить
        </button>
      </div>
    )
  }

  return (
    <div className={styles.noteEditor}>
      <label className="visually-hidden" htmlFor={`appointment-note-${appointment.id}`}>
        Заметка к записи {appointment.patientName}
      </label>
      <textarea
        id={`appointment-note-${appointment.id}`}
        className={styles.noteInput}
        rows={3}
        maxLength={2000}
        value={draft}
        autoFocus
        onChange={(event) => setDraft(event.target.value)}
      />
      {error ? <p className={styles.noteError} role="alert">{error}</p> : null}
      <div className={styles.noteActions}>
        <Button variant="primary" onClick={save} isBusy={isSaving}>
          Сохранить
        </Button>
        <Button
          variant="ghost"
          disabled={isSaving}
          onClick={() => {
            setError(null)
            setIsEditing(false)
          }}
        >
          Отмена
        </Button>
      </div>
    </div>
  )
}

function groupByDay(items: Appointment[]): Array<[string, Appointment[]]> {
  const groups = new Map<string, Appointment[]>()
  for (const item of items) {
    const key = localDateKey(item.start)
    const bucket = groups.get(key)
    if (bucket) bucket.push(item)
    else groups.set(key, [item])
  }
  return [...groups.entries()]
}

export function AppointmentsPanel({
  rules,
  exceptions,
  vacations,
}: {
  rules: AvailabilityRule[] | null
  exceptions: AvailabilityException[]
  vacations: VacationPeriod[]
}) {
  const { data, error, isLoading, reload, replace } = useAsyncData<Appointment[]>(
    "/api/dashboard/appointments"
  )
  const [view, setView] = useState<ViewMode>("table")
  const [selectedDate, setSelectedDate] = useState<string | null>(null)
  const [isAdding, setIsAdding] = useState(false)
  const [justCreatedId, setJustCreatedId] = useState<string | null>(null)

  const all = data ? [...data].sort(byStart) : []

  const appointmentsByDate = new Map<string, number>()
  for (const item of all) {
    const key = localDateKey(item.start)
    appointmentsByDate.set(key, (appointmentsByDate.get(key) ?? 0) + 1)
  }

  const exceptionsByDate = new Map<string, AvailabilityException[]>()
  for (const item of exceptions) {
    const bucket = exceptionsByDate.get(item.date)
    if (bucket) bucket.push(item)
    else exceptionsByDate.set(item.date, [item])
  }

  const appointments = selectedDate
    ? all.filter((item) => localDateKey(item.start) === selectedDate)
    : all

  function updateAppointment(updated: Appointment) {
    replace((data ?? []).map((item) => (item.id === updated.id ? updated : item)))
  }

  function addAppointment(created: Appointment) {
    replace([...(data ?? []), created])
    setIsAdding(false)
    setJustCreatedId(created.id)
    // Открываем день новой записи: иначе она теряется среди всех остальных, и
    // непонятно, сохранилась ли она вообще.
    setSelectedDate(localDateKey(created.start))
  }

  return (
    <Panel
      title="Записи пациентов"
      description="Выберите день в календаре, чтобы посмотреть его записи."
      action={
        <div className={styles.panelActions}>
          <Button
            icon={<Plus size={18} aria-hidden="true" />}
            onClick={() => {
              setJustCreatedId(null)
              setIsAdding((previous) => !previous)
            }}
          >
            {isAdding ? "Скрыть форму" : "Добавить запись"}
          </Button>
          <div className={styles.viewToggle} role="group" aria-label="Вид записей">
          <button
            type="button"
            className={view === "table" ? styles.toggleActive : styles.toggle}
            aria-pressed={view === "table"}
            onClick={() => setView("table")}
          >
            <Table size={16} aria-hidden="true" />
            Таблица
          </button>
          <button
            type="button"
            className={view === "list" ? styles.toggleActive : styles.toggle}
            aria-pressed={view === "list"}
            onClick={() => setView("list")}
          >
            <List size={16} aria-hidden="true" />
            Список
          </button>
          </div>
        </div>
      }
    >
      {isAdding ? (
        <NewAppointmentForm
          defaultDate={selectedDate}
          onCreated={addAppointment}
          onCancel={() => setIsAdding(false)}
        />
      ) : null}

      {justCreatedId ? (
        <p className={styles.created} role="status">
          Запись создана и подтверждена — время в календаре занято.
        </p>
      ) : null}

      <div className={styles.layout}>
        <div className={styles.calendarSlot}>
          <MonthCalendar
            appointmentsByDate={appointmentsByDate}
            exceptionsByDate={exceptionsByDate}
            vacations={vacations}
            rules={rules}
            selectedDate={selectedDate}
            onSelect={setSelectedDate}
          />
        </div>

        <div className={styles.records}>
          <p className={styles.recordsTitle} aria-live="polite">
            {selectedDate
              ? `Записи на ${formatDateLabel(selectedDate)}: ${appointments.length}`
              : `Все записи: ${all.length}`}
          </p>

          {error ? <ErrorBlock message={error} onRetry={reload} /> : null}
          {isLoading && !data ? (
            <LoadingRows rows={3} label="Загружаем записи…" />
          ) : null}

          {data && appointments.length === 0 ? (
            <EmptyBlock
              icon={<CalendarClock size={22} aria-hidden="true" />}
              title={selectedDate ? "На этот день записей нет" : "Записей нет"}
              description={
                selectedDate
                  ? "Выберите другой день или посмотрите все записи."
                  : "Как только пациент подтвердит время, запись появится здесь."
              }
              action={
                selectedDate ? (
                  <Button onClick={() => setSelectedDate(null)}>
                    Показать все дни
                  </Button>
                ) : undefined
              }
            />
          ) : null}

          {appointments.length > 0 && view === "table" ? (
            <AppointmentsTable appointments={appointments} onSaved={updateAppointment} />
          ) : null}

          {appointments.length > 0 && view === "list" ? (
            <AppointmentsList appointments={appointments} onSaved={updateAppointment} />
          ) : null}
        </div>
      </div>
    </Panel>
  )
}

function AppointmentsTable({
  appointments,
  onSaved,
}: {
  appointments: Appointment[]
  onSaved: (appointment: Appointment) => void
}) {
  return (
    <div className={styles.tableWrap}>
      <table className={styles.table} role="table">
        <caption className="visually-hidden">
          Записи пациентов: дата и время, пациент, телефон, услуга, статус,
          источник, напоминание и заметка
        </caption>
        <thead role="rowgroup" className={styles.thead}>
          <tr role="row">
            <th role="columnheader" scope="col">
              Дата и время
            </th>
            <th role="columnheader" scope="col">
              Пациент
            </th>
            <th role="columnheader" scope="col">
              Телефон
            </th>
            <th role="columnheader" scope="col">
              Услуга
            </th>
            <th role="columnheader" scope="col">
              Статус
            </th>
            <th role="columnheader" scope="col">
              Источник
            </th>
            <th role="columnheader" scope="col">
              Напоминание
            </th>
            <th role="columnheader" scope="col">
              Заметка
            </th>
          </tr>
        </thead>
        <tbody role="rowgroup">
          {appointments.map((item) => (
            <tr role="row" key={item.id}>
              <td role="cell" data-label="Дата и время">
                <span className={styles.when}>
                  {formatDayHeading(item.start)}, {formatTime(item.start)}–
                  {formatTime(item.end)}
                </span>
              </td>
              <td role="cell" data-label="Пациент">
                {item.patientName}
              </td>
              <td role="cell" data-label="Телефон">
                <span className={styles.phone}>{item.patientPhone}</span>
              </td>
              <td role="cell" data-label="Услуга">
                {item.serviceName}
                {item.staffName ? (
                  <span className={styles.staffName}>{item.staffName}</span>
                ) : null}
              </td>
              <td role="cell" data-label="Статус">
                <AppointmentStatus appointment={item} />
              </td>
              <td role="cell" data-label="Источник">
                {APPOINTMENT_SOURCE_LABEL[item.source]}
              </td>
              <td role="cell" data-label="Напоминание">
                <Reminder appointment={item} />
              </td>
              <td role="cell" data-label="Заметка">
                <AppointmentNote appointment={item} onSaved={onSaved} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

function AppointmentsList({
  appointments,
  onSaved,
}: {
  appointments: Appointment[]
  onSaved: (appointment: Appointment) => void
}) {
  return (
    <div className={styles.list}>
      {groupByDay(appointments).map(([key, items]) => (
        <section className={styles.dayGroup} key={key}>
          <h4 className={styles.dayHeading}>{formatDayHeading(items[0].start)}</h4>
          <ul className={styles.cards}>
            {items.map((item) => (
              <li className={styles.card} key={item.id}>
                <div className={styles.cardHeader}>
                  <span className={styles.cardTime}>
                    {formatTime(item.start)}–{formatTime(item.end)}
                  </span>
                  <AppointmentStatus appointment={item} />
                </div>

                <p className={styles.cardName}>{item.patientName}</p>

                <dl className={styles.cardFacts}>
                  <div className={styles.cardFact}>
                    <dt>Телефон</dt>
                    <dd className={styles.phone}>{item.patientPhone}</dd>
                  </div>
                  <div className={styles.cardFact}>
                    <dt>Услуга</dt>
                    <dd>{item.serviceName}</dd>
                  </div>
                  {item.staffName ? (
                    <div className={styles.cardFact}>
                      <dt>Врач</dt>
                      <dd>{item.staffName}</dd>
                    </div>
                  ) : null}
                  <div className={styles.cardFact}>
                    <dt>Источник</dt>
                    <dd>{APPOINTMENT_SOURCE_LABEL[item.source]}</dd>
                  </div>
                  <div className={styles.cardFact}>
                    <dt>Напоминание</dt>
                    <dd>
                      <Reminder appointment={item} />
                    </dd>
                  </div>
                  <div className={styles.cardFact}>
                    <dt>Заметка</dt>
                    <dd>
                      <AppointmentNote appointment={item} onSaved={onSaved} />
                    </dd>
                  </div>
                </dl>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  )
}
