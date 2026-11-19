"use client"

import { useMemo, useRef, useState } from "react"
import { CalendarPlus, TriangleAlert } from "lucide-react"
import type { Appointment, Service, StaffMember } from "@/lib/types"
import type { SlotConflict } from "@/lib/booking/slots"
import { Button } from "../ui/Button"
import { Field, Select, TextArea, TextInput } from "../ui/Field"
import { FormMessage } from "../ui/States"
import { useAsyncData } from "../hooks/useAsyncData"
import { ApiError, apiSend } from "../api"
import { todayIsoDate } from "../format"
import styles from "./NewAppointmentForm.module.css"

/**
 * Запись, заведённая администратором вручную.
 *
 * Пациент звонит или приходит без WhatsApp — и такой приём обязан занимать
 * время в календаре. Пока его нельзя было завести здесь, агент предлагал занятый
 * слот следующему написавшему, и на одно кресло приходили двое.
 *
 * Форма не проверяет расписание сама: это делает сервер, у которого есть часовой
 * пояс клиники, отпуска и чужие записи. Клиент повторял бы ту же логику второй
 * раз и неизбежно разошёлся бы с ней. Зато отказ сервера форма разбирает: 409
 * приносит не только фразу, но и чей это приём и какие окна свободны.
 */

interface SlotSuggestion {
  time: string
  staffId: string | null
  staffName: string | null
}

interface ConflictPayload {
  conflict: SlotConflict | null
  suggestions: SlotSuggestion[]
  otherStaff: Array<{ id: string; name: string }>
}

/**
 * Отказ словами: «11:30 у Анны занято» жирным и «до 12:30 приём Асель
 * Досжановой» обычным. Строка с одним «время занято» не даёт администратору
 * ничего, что он мог бы сказать пациенту в трубку.
 */
function explainConflict(
  conflict: SlotConflict | null,
  fallback: string,
): { lead: string; detail: string } {
  if (!conflict) return { lead: fallback, detail: "" }

  switch (conflict.kind) {
    case "busy": {
      const where = conflict.staffName ? ` у ${conflict.staffName}` : ""
      return {
        lead: `${conflict.at}${where} занято:`,
        detail: conflict.patientName
          ? `до ${conflict.until} приём ${conflict.patientName}.`
          : `до ${conflict.until} идёт другой приём.`,
      }
    }
    case "break":
      return {
        lead: `${conflict.start}–${conflict.end} — перерыв.`,
        detail: "В перерыв записать нельзя.",
      }
    case "blocked":
      return {
        lead: `${conflict.start}–${conflict.end} закрыто.`,
        detail: conflict.reason ?? "Время заблокировано в настройках расписания.",
      }
    case "closed":
      return {
        lead: "В этот день клиника не принимает.",
        detail: conflict.reason ?? "Выберите другой день.",
      }
    case "absent":
      return {
        lead: `${conflict.staffName} в этот день отсутствует.`,
        detail: conflict.reason ?? "Выберите другой день или другого врача.",
      }
    case "off_hours": {
      const who = conflict.staffName ?? "Клиника"
      const hours =
        conflict.workingStart && conflict.workingEnd
          ? `Рабочие часы: ${conflict.workingStart}–${conflict.workingEnd}.`
          : "В расписании на этот день нет рабочих часов."
      return { lead: `${who} в это время не принимает.`, detail: hours }
    }
  }
}

export function NewAppointmentForm({
  defaultDate,
  defaultTime = null,
  onCreated,
  onCancel,
}: {
  defaultDate: string | null
  /** Время, на которое тапнули в агенде: «10:30» вместо ежедневных 10:00. */
  defaultTime?: string | null
  onCreated: (appointment: Appointment) => void
  onCancel: () => void
}) {
  const services = useAsyncData<Service[]>("/api/dashboard/services")
  const staff = useAsyncData<StaffMember[]>("/api/dashboard/staff")

  const activeServices = useMemo(
    () => (services.data ?? []).filter((item) => item.isActive),
    [services.data],
  )
  const activeStaff = useMemo(
    () => (staff.data ?? []).filter((item) => item.isActive),
    [staff.data],
  )

  const [patientName, setPatientName] = useState("")
  const [patientPhone, setPatientPhone] = useState("")
  const [serviceId, setServiceId] = useState("")
  const [staffId, setStaffId] = useState("")
  const [date, setDate] = useState(defaultDate ?? todayIsoDate())
  const [time, setTime] = useState(defaultTime ?? "10:00")
  const [notes, setNotes] = useState("")
  const [isSending, setIsSending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [conflict, setConflict] = useState<ConflictPayload | null>(null)
  const staffFieldRef = useRef<HTMLSelectElement>(null)

  // Правка времени, даты, врача или услуги снимает отказ: проверять его заново
  // будет сервер, а держать на экране разбор уже неактуального конфликта —
  // значит показывать администратору неправду.
  function clearConflict() {
    setConflict(null)
    setError(null)
  }

  // Врачей, оказывающих выбранную услугу, показываем отдельно: список «всех
  // сотрудников» приводил бы к отказу сервера уже после заполнения формы.
  const eligibleStaff = serviceId
    ? activeStaff.filter(
        (item) =>
          item.services.length === 0 ||
          item.services.some((rate) => rate.serviceId === serviceId),
      )
    : activeStaff

  const service = activeServices.find((item) => item.id === serviceId)
  const doctor = eligibleStaff.find((item) => item.id === staffId)
  const durationMinutes =
    doctor?.services.find((rate) => rate.serviceId === serviceId)?.durationMinutes ??
    service?.durationMinutes ??
    null

  const staffRequired = activeStaff.length > 0
  const filledIn =
    patientName.trim().length >= 2 &&
    patientPhone.trim().length >= 5 &&
    serviceId !== "" &&
    (!staffRequired || staffId !== "") &&
    date !== "" &&
    time !== ""
  // Пока конфликт не решён, сохранять нечего: сервер откажет тем же отказом, а
  // администратор решит, что кнопка сломалась.
  const canSubmit = filledIn && conflict === null

  async function handleSubmit() {
    setIsSending(true)
    setError(null)
    setConflict(null)
    try {
      const created = await apiSend<Appointment>(
        "/api/dashboard/appointments",
        "POST",
        {
          patientName: patientName.trim(),
          patientPhone: patientPhone.trim(),
          serviceId,
          staffId: staffId || null,
          date,
          time,
          notes: notes.trim() || undefined,
        },
      )
      onCreated(created)
    } catch (cause) {
      const message =
        cause instanceof Error ? cause.message : "Не удалось сохранить запись."
      if (cause instanceof ApiError && cause.status === 409) {
        const payload = (cause.payload ?? {}) as Partial<ConflictPayload>
        setConflict({
          conflict: payload.conflict ?? null,
          suggestions: payload.suggestions ?? [],
          otherStaff: payload.otherStaff ?? [],
        })
      }
      setError(message)
    } finally {
      setIsSending(false)
    }
  }

  const loadError = services.error ?? staff.error
  const explained = conflict ? explainConflict(conflict.conflict, error ?? "") : null
  const timeIsWrong =
    conflict !== null && conflict.conflict?.kind !== "closed"
  const dateIsWrong = conflict?.conflict?.kind === "closed"

  return (
    <section className={styles.form} aria-label="Новая запись">
      {loadError ? (
        <FormMessage tone="danger">
          Не удалось загрузить услуги и сотрудников: {loadError}
        </FormMessage>
      ) : null}

      {/*
        Порядок полей — имя, услуга, врач, телефон, затем дата и время: то, что
        администратор правит последним и переспрашивает у пациента, стоит у
        нижней кромки, рядом с объяснением конфликта и кнопками.
      */}
      <div className={styles.grid}>
        <Field label="Имя пациента" htmlFor="new-appointment-name">
          <TextInput
            id="new-appointment-name"
            value={patientName}
            maxLength={200}
            placeholder="Например: Асель Досжанова"
            onChange={(event) => setPatientName(event.target.value)}
          />
        </Field>

        <Field label="Услуга" htmlFor="new-appointment-service">
          <Select
            id="new-appointment-service"
            value={serviceId}
            onChange={(event) => {
              setServiceId(event.target.value)
              // Врач мог оказаться неподходящим для новой услуги — сбрасываем,
              // чтобы в форме не остался выбор, который сервер отклонит.
              setStaffId("")
              clearConflict()
            }}
          >
            <option value="">Выберите услугу</option>
            {activeServices.map((item) => (
              <option key={item.id} value={item.id}>
                {item.name} — {item.durationMinutes} мин
              </option>
            ))}
          </Select>
        </Field>

        <Field
          label="Врач"
          htmlFor="new-appointment-staff"
          hint={
            staffRequired
              ? undefined
              : "Сотрудники не заведены — приём займёт всю клинику"
          }
        >
          <Select
            id="new-appointment-staff"
            ref={staffFieldRef}
            value={staffId}
            disabled={!staffRequired}
            onChange={(event) => {
              setStaffId(event.target.value)
              clearConflict()
            }}
          >
            <option value="">
              {staffRequired ? "Выберите врача" : "Без врача"}
            </option>
            {eligibleStaff.map((item) => (
              <option key={item.id} value={item.id}>
                {[item.lastName, item.firstName].filter(Boolean).join(" ")}
                {item.specialty ? ` — ${item.specialty}` : ""}
              </option>
            ))}
          </Select>
        </Field>

        <Field
          label="Телефон"
          htmlFor="new-appointment-phone"
          hint="В любом виде — сохранится в общем формате"
        >
          <TextInput
            id="new-appointment-phone"
            type="tel"
            value={patientPhone}
            maxLength={40}
            placeholder="+7 700 123 45 67"
            onChange={(event) => setPatientPhone(event.target.value)}
          />
        </Field>
      </div>

      <div className={styles.whenRow}>
        <Field label="Дата" htmlFor="new-appointment-date">
          <TextInput
            id="new-appointment-date"
            type="date"
            value={date}
            aria-invalid={dateIsWrong || undefined}
            onChange={(event) => {
              setDate(event.target.value)
              clearConflict()
            }}
          />
        </Field>

        <Field
          label="Время"
          htmlFor="new-appointment-time"
          hint={
            durationMinutes ? `Приём займёт ${durationMinutes} мин` : "Время клиники"
          }
        >
          <TextInput
            id="new-appointment-time"
            type="time"
            step={900}
            value={time}
            aria-invalid={timeIsWrong || undefined}
            onChange={(event) => {
              setTime(event.target.value)
              clearConflict()
            }}
          />
        </Field>
      </div>

      {/*
        Отказ стоит прямо под временем, а не общей полосой в конце формы: он
        объясняет конкретное поле и предлагает готовые окна одним нажатием.
      */}
      {explained ? (
        <div className={styles.conflict} role="alert">
          <TriangleAlert className={styles.conflictIcon} size={20} aria-hidden="true" />
          <div className={styles.conflictText}>
            <p>
              <strong>{explained.lead}</strong>
              {explained.detail ? ` ${explained.detail}` : null}
            </p>
            {conflict && (conflict.suggestions.length > 0 || conflict.otherStaff.length > 0) ? (
              <div className={styles.conflictChips}>
                {conflict.suggestions.map((slot) => (
                  <button
                    type="button"
                    key={`${slot.time}-${slot.staffId ?? ""}`}
                    className={styles.conflictChip}
                    onClick={() => {
                      setTime(slot.time)
                      if (slot.staffId) setStaffId(slot.staffId)
                      clearConflict()
                    }}
                  >
                    {slot.time}
                    {slot.staffId && slot.staffId !== staffId && slot.staffName
                      ? ` · ${slot.staffName}`
                      : ""}
                  </button>
                ))}
                {conflict.otherStaff.length > 0 ? (
                  <button
                    type="button"
                    className={styles.conflictChip}
                    onClick={() => staffFieldRef.current?.focus()}
                  >
                    Другой врач
                  </button>
                ) : null}
              </div>
            ) : (
              <p className={styles.conflictEmpty}>
                Свободного времени в этот день не осталось — выберите другой день.
              </p>
            )}
          </div>
        </div>
      ) : null}

      <Field
        label="Комментарий"
        htmlFor="new-appointment-notes"
        hint="Виден только вам, пациенту не отправляется"
      >
        <TextArea
          id="new-appointment-notes"
          rows={3}
          maxLength={2000}
          value={notes}
          placeholder="Например: записан по телефону, просил напомнить накануне"
          onChange={(event) => setNotes(event.target.value)}
        />
      </Field>

      {error && !explained ? <FormMessage tone="danger">{error}</FormMessage> : null}

      {/*
        Кнопки закреплены внизу формы: с открытой клавиатурой на шторку остаётся
        около 750 px, и «Создать запись» уезжала под клавиатуру ровно тогда,
        когда администратор дописывал последнее поле.
      */}
      <div className={styles.actions}>
        <Button
          variant="primary"
          icon={<CalendarPlus size={18} aria-hidden="true" />}
          onClick={handleSubmit}
          disabled={!canSubmit}
          isBusy={isSending}
        >
          {isSending ? "Сохраняем…" : "Создать запись"}
        </Button>
        <Button variant="ghost" onClick={onCancel} disabled={isSending}>
          Отмена
        </Button>
      </div>
    </section>
  )
}
