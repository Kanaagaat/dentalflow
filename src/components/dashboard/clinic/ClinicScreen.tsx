"use client"

import { useEffect, useState } from "react"
import type {
  AvailabilityRule,
  ClinicProfile,
  PricingMode,
  Schedule,
  Service,
  StaffMember,
  Weekday,
} from "@/lib/types"
import { PageHeader } from "../layout/PageHeader"
import { Panel } from "../ui/Panel"
import { Button } from "../ui/Button"
import { Field, RadioOption, Select, TextInput } from "../ui/Field"
import { ErrorBlock, FormMessage, LoadingRows } from "../ui/States"
import { WeekScheduleEditor } from "../schedule/WeekScheduleEditor"
import { StaffPanel } from "./StaffPanel"
import { useAsyncData } from "../hooks/useAsyncData"
import { apiSend } from "../api"
import styles from "./ClinicScreen.module.css"

/**
 * Часовые пояса Казахстана и соседних стран, где работают пациенты клиники.
 * Полный список IANA (600+ зон) в выпадающем списке нечитаем, а часовой пояс
 * выбирают один раз при настройке.
 */
const TIMEZONES = [
  { value: "Asia/Almaty", label: "Алматы, Астана (UTC+5)" },
  { value: "Asia/Aqtobe", label: "Актобе (UTC+5)" },
  { value: "Asia/Qostanay", label: "Костанай (UTC+5)" },
  { value: "Asia/Qyzylorda", label: "Кызылорда (UTC+5)" },
  { value: "Asia/Aqtau", label: "Актау (UTC+5)" },
  { value: "Asia/Atyrau", label: "Атырау (UTC+5)" },
  { value: "Asia/Oral", label: "Уральск (UTC+5)" },
  { value: "Asia/Bishkek", label: "Бишкек (UTC+6)" },
  { value: "Asia/Tashkent", label: "Ташкент (UTC+5)" },
  { value: "Europe/Moscow", label: "Москва (UTC+3)" },
]

export function ClinicScreen() {
  const profile = useAsyncData<ClinicProfile>("/api/dashboard/clinic")
  const schedule = useAsyncData<Schedule>("/api/dashboard/schedule")
  const services = useAsyncData<Service[]>("/api/dashboard/services")
  const staff = useAsyncData<StaffMember[]>("/api/dashboard/staff")

  return (
    <>
      <PageHeader
        title="Клиника"
        description="Название, часы работы и сотрудники. Агент отвечает пациентам по этим данным."
      />

      <div className={styles.page}>
        <ProfilePanel data={profile} />
        <SchedulePanel data={schedule} />
        <StaffPanel
          staff={staff}
          services={services}
          pricingMode={profile.data?.pricingMode ?? "shared"}
          clinicWeek={schedule.data?.rules ?? null}
        />
      </div>
    </>
  )
}

// ─── Профиль клиники ───────────────────────────────────────────────────────

function ProfilePanel({
  data,
}: {
  data: ReturnType<typeof useAsyncData<ClinicProfile>>
}) {
  const [draft, setDraft] = useState<ClinicProfile | null>(null)
  const [isSaving, setIsSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [isSaved, setIsSaved] = useState(false)

  useEffect(() => {
    if (data.data) setDraft(data.data)
  }, [data.data])

  const isDirty =
    draft !== null &&
    data.data !== null &&
    JSON.stringify(draft) !== JSON.stringify(data.data)

  function update(patch: Partial<ClinicProfile>) {
    setIsSaved(false)
    setDraft((previous) => (previous ? { ...previous, ...patch } : previous))
  }

  async function handleSave() {
    if (!draft) return
    if (!draft.name.trim()) {
      setError("Укажите название клиники — агент называет его пациентам.")
      return
    }

    setIsSaving(true)
    setError(null)
    try {
      const saved = await apiSend<ClinicProfile>("/api/dashboard/clinic", "PATCH", {
        ...draft,
        name: draft.name.trim(),
      })
      data.replace(saved)
      setDraft(saved)
      setIsSaved(true)
    } catch (cause) {
      setError(
        cause instanceof Error ? cause.message : "Не удалось сохранить настройки."
      )
    } finally {
      setIsSaving(false)
    }
  }

  if (data.error) return <ErrorBlock message={data.error} onRetry={data.reload} />
  if (!draft) return <LoadingRows rows={3} label="Загружаем настройки клиники…" />

  const knownZone = TIMEZONES.some((zone) => zone.value === draft.timezone)

  return (
    <Panel
      title="Профиль клиники"
      description="Название, контакты и часовой пояс. Их агент называет пациентам."
      action={
        <Button variant="primary" onClick={handleSave} disabled={!isDirty} isBusy={isSaving}>
          {isSaving ? "Сохраняем…" : "Сохранить"}
        </Button>
      }
    >
      <div className={styles.form}>
        <div className={styles.formRow}>
          <Field label="Название клиники" htmlFor="clinic-name">
            <TextInput
              id="clinic-name"
              value={draft.name}
              onChange={(event) => update({ name: event.target.value })}
            />
          </Field>
          <Field
            label="Телефон"
            htmlFor="clinic-phone"
            hint="Агент дает этот номер, когда пациент просит позвонить"
          >
            <TextInput
              id="clinic-phone"
              type="tel"
              value={draft.phone}
              aria-describedby="clinic-phone-hint"
              onChange={(event) => update({ phone: event.target.value })}
            />
          </Field>
        </div>

        <div className={styles.formRow}>
          <Field label="Адрес" htmlFor="clinic-address">
            <TextInput
              id="clinic-address"
              value={draft.address}
              onChange={(event) => update({ address: event.target.value })}
            />
          </Field>
          <Field
            label="Часовой пояс"
            htmlFor="clinic-timezone"
            hint="По нему считается свободное время и время напоминаний"
          >
            <Select
              id="clinic-timezone"
              value={draft.timezone}
              aria-describedby="clinic-timezone-hint"
              onChange={(event) => update({ timezone: event.target.value })}
            >
              {knownZone ? null : (
                <option value={draft.timezone}>{draft.timezone}</option>
              )}
              {TIMEZONES.map((zone) => (
                <option key={zone.value} value={zone.value}>
                  {zone.label}
                </option>
              ))}
            </Select>
          </Field>
        </div>

        <fieldset className={styles.modeGroup}>
          <legend className={styles.modeLegend}>Ценообразование</legend>
          <RadioOption
            name="pricing-mode"
            value="shared"
            checked={draft.pricingMode === "shared"}
            label="Общее для всей клиники"
            description="Цена услуги одна и не зависит от врача."
            onChange={(value) => update({ pricingMode: value as PricingMode })}
          />
          <RadioOption
            name="pricing-mode"
            value="per_staff"
            checked={draft.pricingMode === "per_staff"}
            label="У каждого сотрудника своя"
            description="Цена берется у врача. Там, где своя цена не указана, действует общий прайс."
            onChange={(value) => update({ pricingMode: value as PricingMode })}
          />
        </fieldset>

        <div className={styles.status} aria-live="polite">
          {error ? <FormMessage tone="danger">{error}</FormMessage> : null}
          {isSaved && !isDirty ? (
            <FormMessage tone="success">Настройки клиники сохранены.</FormMessage>
          ) : null}
        </div>
      </div>
    </Panel>
  )
}

// ─── Часы работы клиники ───────────────────────────────────────────────────

function SchedulePanel({
  data,
}: {
  data: ReturnType<typeof useAsyncData<Schedule>>
}) {
  const [rules, setRules] = useState<AvailabilityRule[] | null>(null)
  const [isSaving, setIsSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [isSaved, setIsSaved] = useState(false)

  useEffect(() => {
    if (data.data) setRules(data.data.rules)
  }, [data.data])

  const isDirty =
    rules !== null &&
    data.data !== null &&
    JSON.stringify(rules) !== JSON.stringify(data.data.rules)

  function updateRule(weekday: Weekday, patch: Partial<AvailabilityRule>) {
    setIsSaved(false)
    setRules((previous) =>
      previous
        ? previous.map((rule) =>
            rule.weekday === weekday ? { ...rule, ...patch } : rule
          )
        : previous
    )
  }

  async function handleSave() {
    if (!rules) return
    setIsSaving(true)
    setError(null)
    try {
      const next = await apiSend<Schedule>("/api/dashboard/schedule", "PUT", { rules })
      data.replace(next)
      setRules(next.rules)
      setIsSaved(true)
    } catch (cause) {
      setError(
        cause instanceof Error ? cause.message : "Не удалось сохранить часы работы."
      )
    } finally {
      setIsSaving(false)
    }
  }

  if (data.error) return <ErrorBlock message={data.error} onRetry={data.reload} />
  if (!rules) return <LoadingRows rows={3} label="Загружаем часы работы…" />

  return (
    <Panel
      title="Часы работы клиники"
      description="Общий график. По нему принимают все сотрудники, у которых не задано свое расписание."
      action={
        <Button variant="primary" onClick={handleSave} disabled={!isDirty} isBusy={isSaving}>
          {isSaving ? "Сохраняем…" : "Сохранить часы"}
        </Button>
      }
    >
      <div className={styles.form}>
        <WeekScheduleEditor rules={rules} idPrefix="clinic-hours" onChange={updateRule} />

        <div className={styles.status} aria-live="polite">
          {error ? <FormMessage tone="danger">{error}</FormMessage> : null}
          {isSaved && !isDirty ? (
            <FormMessage tone="success">Часы работы сохранены.</FormMessage>
          ) : null}
          {isDirty && !error ? (
            <p className={styles.dirtyHint}>
              Есть несохраненные изменения. Агент увидит их после сохранения.
            </p>
          ) : null}
        </div>
      </div>
    </Panel>
  )
}
