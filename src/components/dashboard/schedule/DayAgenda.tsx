"use client"

import { CalendarOff, Plus } from "lucide-react"
import type {
  Appointment,
  AvailabilityException,
  AvailabilityRule,
  VacationPeriod,
} from "@/lib/types"
import { APPOINTMENT_STATUS_LABEL } from "../labels"
import { formatDuration, formatTime } from "../format"
import { buildAgendaDay, minutesToTime } from "./agenda"
import styles from "./DayAgenda.module.css"

/**
 * Список приёмов за день: время слева, пациент и услуга справа, статус словом.
 *
 * Пустые окна — не пустота, а строки-заготовки: тап создаёт запись ровно на это
 * время. Перерыв показан разделителем, чтобы было видно, что слот занять нельзя.
 */
export function DayAgenda({
  date,
  appointments,
  rules,
  exceptions,
  vacations,
  selectedId,
  onSelect,
  onCreateAt,
}: {
  date: string
  appointments: Appointment[]
  rules: AvailabilityRule[] | null
  exceptions: AvailabilityException[]
  vacations: VacationPeriod[]
  selectedId: string | null
  onSelect: (id: string) => void
  onCreateAt: (time: string) => void
}) {
  const { rows, isDayOff, vacationNote } = buildAgendaDay({
    date,
    appointments,
    rules,
    exceptions,
    vacations,
  })

  return (
    <div className={styles.agenda} aria-label="Приёмы за день">
      {vacationNote ? <p className={styles.note}>{vacationNote}</p> : null}

      {isDayOff ? (
        <p className={styles.note}>
          <CalendarOff size={16} aria-hidden="true" />
          Нерабочий день — агент не предлагает это время пациентам.
        </p>
      ) : null}

      {rows.length === 0 ? (
        <p className={styles.empty}>
          В этот день нет ни приёмов, ни свободных часов. Проверьте рабочие дни в
          настройках расписания.
        </p>
      ) : null}

      <ul className={styles.rows}>
        {rows.map((row) => {
          if (row.kind === "break") {
            return (
              <li className={styles.break} key={`break-${row.start}-${row.end}`}>
                <span className={styles.breakTime}>
                  {minutesToTime(row.start)}–{minutesToTime(row.end)}
                </span>
                <span className={styles.breakLine} aria-hidden="true" />
                <span>{row.label}</span>
              </li>
            )
          }

          if (row.kind === "free") {
            const time = minutesToTime(row.start)
            return (
              <li key={`free-${row.start}-${row.end}`}>
                <button
                  type="button"
                  className={styles.free}
                  onClick={() => onCreateAt(time)}
                >
                  <span className={styles.freeTime}>
                    {time} · свободно {formatDuration(row.end - row.start)}
                  </span>
                  <Plus size={18} aria-hidden="true" />
                </button>
              </li>
            )
          }

          const { appointment } = row
          return (
            <li key={appointment.id}>
              <button
                type="button"
                className={`${styles.card} ${styles[`status_${appointment.status}`]} ${
                  selectedId === appointment.id ? styles.cardSelected : ""
                }`}
                aria-current={selectedId === appointment.id ? "true" : undefined}
                onClick={() => onSelect(appointment.id)}
              >
                <span className={styles.when}>
                  <span className={styles.time}>{formatTime(appointment.start)}</span>
                  <span className={styles.duration}>
                    {formatDuration(row.end - row.start)}
                  </span>
                </span>
                <span className={styles.body}>
                  <span className={styles.patient}>{appointment.patientName}</span>
                  <span className={styles.service}>{appointment.serviceName}</span>
                  <span className={styles.meta}>
                    <span className={styles.badge}>
                      {APPOINTMENT_STATUS_LABEL[appointment.status]}
                    </span>
                    {appointment.staffName ? (
                      <span className={styles.doctor}>{appointment.staffName}</span>
                    ) : null}
                  </span>
                </span>
              </button>
            </li>
          )
        })}
      </ul>
    </div>
  )
}
