"use client"

import { useEffect, useState } from "react"
import Link from "next/link"
import { ArrowLeft, CalendarOff, Plus, Trash2 } from "lucide-react"
import type {
  AvailabilityException,
  AvailabilityRule,
  ExceptionType,
  Schedule,
  StaffAbsenceView,
  StaffMember,
  VacationPeriod,
  Weekday,
} from "@/lib/types"
import { WeekScheduleEditor } from "./WeekScheduleEditor"
import { VacationsPanel } from "./VacationsPanel"
import { StaffAbsencesPanel } from "./StaffAbsencesPanel"
import { Panel } from "../ui/Panel"
import { Button, IconButton } from "../ui/Button"
import { Field, Select, TextInput } from "../ui/Field"
import { StatusBadge } from "../ui/StatusBadge"
import { EmptyBlock, ErrorBlock, FormMessage, LoadingRows } from "../ui/States"
import { useAsyncData } from "../hooks/useAsyncData"
import { apiSend } from "../api"
import { EXCEPTION_TYPE_LABEL } from "../labels"
import { formatDateLabel, todayIsoDate } from "../format"
import styles from "./ScheduleSettingsScreen.module.css"

/**
 * Рабочие часы, отпуска и разовые исключения — отдельной страницей.
 *
 * Раньше всё это лежало под календарём на «Расписании». На телефоне календарь
 * занимает экран целиком, и настройки, которые открывают раз в месяц, толкали
 * вниз то, ради чего страницу открывают каждый день. Заодно кнопка «Сохранить»
 * перестала висеть над экраном, где сохранять нечего: здесь она закреплена
 * внизу и называет, что именно не сохранено.
 */
export function ScheduleSettingsScreen() {
  const { data, error, isLoading, reload } =
    useAsyncData<Schedule>("/api/dashboard/schedule")
  const vacations = useAsyncData<VacationPeriod[]>("/api/dashboard/vacations")
  const absences = useAsyncData<StaffAbsenceView[]>("/api/dashboard/absences")
  const staff = useAsyncData<StaffMember[]>("/api/dashboard/staff")

  const [rules, setRules] = useState<AvailabilityRule[] | null>(null)
  const [exceptions, setExceptions] = useState<AvailabilityException[]>([])
  const [isSaving, setIsSaving] = useState(false)
  const [saveError, setSaveError] = useState<string | null>(null)
  const [isSaved, setIsSaved] = useState(false)

  useEffect(() => {
    if (!data) return
    setRules(data.rules)
    setExceptions(data.exceptions)
  }, [data])

  const isDirty =
    data !== null &&
    rules !== null &&
    JSON.stringify(rules) !== JSON.stringify(data.rules)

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
    setSaveError(null)
    setIsSaved(false)
    try {
      const next = await apiSend<Schedule>("/api/dashboard/schedule", "PUT", {
        rules,
      })
      setRules(next.rules)
      setIsSaved(true)
      reload()
    } catch (cause) {
      setSaveError(
        cause instanceof Error ? cause.message : "Не удалось сохранить расписание."
      )
    } finally {
      setIsSaving(false)
    }
  }

  return (
    <div className={styles.screen}>
      <header className={styles.header}>
        <Link href="/dashboard/schedule" className={styles.back}>
          <ArrowLeft size={20} aria-hidden="true" />
          Расписание
        </Link>
        <h1 className={styles.title}>Настройки расписания</h1>
        <p className={styles.description}>
          Агент предлагает пациентам только то время, которое указано здесь.
        </p>
      </header>

      {error ? <ErrorBlock message={error} onRetry={reload} /> : null}
      {isLoading && !rules ? (
        <LoadingRows rows={4} label="Загружаем рабочие часы…" />
      ) : null}

      {rules ? (
        <div className={styles.page}>
          <Panel
            title="Рабочие дни"
            description="Время приема и перерывы для каждого дня недели."
          >
            <WeekScheduleEditor
              rules={rules}
              idPrefix="clinic-week"
              onChange={updateRule}
            />
          </Panel>

          <VacationsPanel vacations={vacations} />

          <StaffAbsencesPanel absences={absences} staff={staff.data ?? []} />

          <ExceptionsPanel
            exceptions={exceptions}
            onAdd={(exception) =>
              setExceptions((previous) =>
                [...previous, exception].sort((a, b) => a.date.localeCompare(b.date))
              )
            }
            onDelete={(id) =>
              setExceptions((previous) => previous.filter((item) => item.id !== id))
            }
          />
        </div>
      ) : null}

      {/*
        Полоса сохранения закреплена у нижней кромки вместо таб-бара: страница
        открывается ради одного действия, и оно не должно уезжать за пределы
        экрана вместе с шестью полями времени.
      */}
      <div className={styles.saveBar} aria-live="polite">
        <span className={styles.saveStatus}>
          {saveError ? (
            <FormMessage tone="danger">{saveError}</FormMessage>
          ) : isDirty ? (
            "Есть несохранённые изменения"
          ) : isSaved ? (
            "Расписание сохранено"
          ) : (
            "Изменений нет"
          )}
        </span>
        <span className={styles.saveActions}>
          {isDirty ? (
            <Button
              variant="ghost"
              onClick={() => {
                setRules(data?.rules ?? null)
                setSaveError(null)
              }}
              disabled={isSaving}
            >
              Отменить
            </Button>
          ) : null}
          <Button
            variant="primary"
            onClick={handleSave}
            disabled={!isDirty}
            isBusy={isSaving}
          >
            {isSaving ? "Сохраняем…" : "Сохранить"}
          </Button>
        </span>
      </div>
    </div>
  )
}

function ExceptionsPanel({
  exceptions,
  onAdd,
  onDelete,
}: {
  exceptions: AvailabilityException[]
  onAdd: (exception: AvailabilityException) => void
  onDelete: (id: string) => void
}) {
  const [date, setDate] = useState(todayIsoDate())
  const [type, setType] = useState<ExceptionType>("time_block")
  const [start, setStart] = useState("15:00")
  const [end, setEnd] = useState("17:00")
  const [reason, setReason] = useState("")
  const [isSending, setIsSending] = useState(false)
  const [formError, setFormError] = useState<string | null>(null)
  const [deletingId, setDeletingId] = useState<string | null>(null)

  const needsTime = type !== "day_off"

  async function handleAdd() {
    setIsSending(true)
    setFormError(null)
    try {
      const created = await apiSend<AvailabilityException>(
        "/api/dashboard/schedule/exceptions",
        "POST",
        {
          date,
          type,
          range: needsTime ? { start, end } : null,
          reason: reason.trim(),
        }
      )
      onAdd(created)
      setReason("")
    } catch (cause) {
      setFormError(
        cause instanceof Error ? cause.message : "Не удалось добавить исключение."
      )
    } finally {
      setIsSending(false)
    }
  }

  async function handleDelete(id: string) {
    setDeletingId(id)
    setFormError(null)
    try {
      await apiSend<void>(`/api/dashboard/schedule/exceptions/${id}`, "DELETE")
      onDelete(id)
    } catch (cause) {
      setFormError(
        cause instanceof Error ? cause.message : "Не удалось удалить исключение."
      )
    } finally {
      setDeletingId(null)
    }
  }

  return (
    <Panel
      title="Выходные и блокировки"
      description="Разовые изменения поверх недельного расписания."
    >
      <div className={styles.exceptionForm}>
        <Field label="Дата" htmlFor="exception-date">
          <TextInput
            id="exception-date"
            type="date"
            value={date}
            onChange={(event) => setDate(event.target.value)}
          />
        </Field>

        <Field label="Что происходит" htmlFor="exception-type">
          <Select
            id="exception-type"
            value={type}
            onChange={(event) => setType(event.target.value as ExceptionType)}
          >
            {(
              Object.keys(EXCEPTION_TYPE_LABEL) as ExceptionType[]
            ).map((value) => (
              <option key={value} value={value}>
                {EXCEPTION_TYPE_LABEL[value]}
              </option>
            ))}
          </Select>
        </Field>

        {needsTime ? (
          <>
            <Field label="Начало" htmlFor="exception-start">
              <TextInput
                id="exception-start"
                type="time"
                step={900}
                value={start}
                onChange={(event) => setStart(event.target.value)}
              />
            </Field>
            <Field label="Окончание" htmlFor="exception-end">
              <TextInput
                id="exception-end"
                type="time"
                step={900}
                value={end}
                onChange={(event) => setEnd(event.target.value)}
              />
            </Field>
          </>
        ) : null}

        <Field label="Причина" htmlFor="exception-reason" hint="Видна только вам">
          <TextInput
            id="exception-reason"
            value={reason}
            placeholder="Например: поставка материалов"
            aria-describedby="exception-reason-hint"
            onChange={(event) => setReason(event.target.value)}
          />
        </Field>

        <div className={styles.exceptionSubmit}>
          <Button
            icon={<Plus size={18} aria-hidden="true" />}
            onClick={handleAdd}
            isBusy={isSending}
          >
            {isSending ? "Добавляем…" : "Добавить"}
          </Button>
        </div>
      </div>

      {formError ? (
        <div className={styles.formError}>
          <FormMessage tone="danger">{formError}</FormMessage>
        </div>
      ) : null}

      <div className={styles.exceptionList}>
        {exceptions.length === 0 ? (
          <EmptyBlock
            icon={<CalendarOff size={22} aria-hidden="true" />}
            title="Исключений нет"
            description="Добавьте выходной или блокировку, если в конкретный день расписание меняется."
          />
        ) : (
          <ul>
            {exceptions.map((item) => (
              <li className={styles.exceptionRow} key={item.id}>
                <div className={styles.exceptionMain}>
                  <span className={styles.exceptionDate}>
                    {formatDateLabel(item.date)}
                  </span>
                  <div className={styles.exceptionMeta}>
                    <StatusBadge
                      tone={item.type === "extra_hours" ? "accent" : "warning"}
                    >
                      {EXCEPTION_TYPE_LABEL[item.type]}
                    </StatusBadge>
                    {item.range ? (
                      <span className={styles.exceptionTime}>
                        {item.range.start}–{item.range.end}
                      </span>
                    ) : (
                      <span className={styles.exceptionTime}>весь день</span>
                    )}
                  </div>
                  {item.reason ? (
                    <span className={styles.exceptionReason}>{item.reason}</span>
                  ) : null}
                </div>
                <IconButton
                  label={`Удалить исключение ${formatDateLabel(item.date)}`}
                  icon={<Trash2 size={18} aria-hidden="true" />}
                  tone="danger"
                  disabled={deletingId === item.id}
                  onClick={() => handleDelete(item.id)}
                />
              </li>
            ))}
          </ul>
        )}
      </div>
    </Panel>
  )
}
