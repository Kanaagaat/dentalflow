"use client"

import { useMemo, useState } from "react"
import { CalendarPlus } from "lucide-react"
import type { Appointment, Service, StaffMember } from "@/lib/types"
import { Button } from "../ui/Button"
import { Field, Select, TextArea, TextInput } from "../ui/Field"
import { FormMessage } from "../ui/States"
import { useAsyncData } from "../hooks/useAsyncData"
import { apiSend } from "../api"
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
 * раз и неизбежно разошёлся бы с ней.
 */
export function NewAppointmentForm({
  defaultDate,
  onCreated,
  onCancel,
}: {
  defaultDate: string | null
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
  const [time, setTime] = useState("10:00")
  const [notes, setNotes] = useState("")
  const [isSending, setIsSending] = useState(false)
  const [error, setError] = useState<string | null>(null)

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
  const canSubmit =
    patientName.trim().length >= 2 &&
    patientPhone.trim().length >= 5 &&
    serviceId !== "" &&
    (!staffRequired || staffId !== "") &&
    date !== "" &&
    time !== ""

  async function handleSubmit() {
    setIsSending(true)
    setError(null)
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
      setError(
        cause instanceof Error ? cause.message : "Не удалось сохранить запись.",
      )
    } finally {
      setIsSending(false)
    }
  }

  const loadError = services.error ?? staff.error

  return (
    <section className={styles.form} aria-label="Новая запись">
      {loadError ? (
        <FormMessage tone="danger">
          Не удалось загрузить услуги и сотрудников: {loadError}
        </FormMessage>
      ) : null}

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

        <Field label="Услуга" htmlFor="new-appointment-service">
          <Select
            id="new-appointment-service"
            value={serviceId}
            onChange={(event) => {
              setServiceId(event.target.value)
              // Врач мог оказаться неподходящим для новой услуги — сбрасываем,
              // чтобы в форме не остался выбор, который сервер отклонит.
              setStaffId("")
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
            value={staffId}
            disabled={!staffRequired}
            onChange={(event) => setStaffId(event.target.value)}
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

        <Field label="Дата" htmlFor="new-appointment-date">
          <TextInput
            id="new-appointment-date"
            type="date"
            value={date}
            onChange={(event) => setDate(event.target.value)}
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
            onChange={(event) => setTime(event.target.value)}
          />
        </Field>
      </div>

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

      {error ? <FormMessage tone="danger">{error}</FormMessage> : null}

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
