"use client"

import { useEffect, useState } from "react"
import { CalendarOff, Plus, Trash2 } from "lucide-react"
import type {
  AvailabilityException,
  AvailabilityRule,
  ExceptionType,
  Schedule,
  TimeRange,
  VacationPeriod,
  Weekday,
} from "@/lib/types"
import { PageHeader } from "../layout/PageHeader"
import { AppointmentsPanel } from "./AppointmentsPanel"
import { VacationsPanel } from "./VacationsPanel"
import { Panel } from "../ui/Panel"
import { Button, IconButton } from "../ui/Button"
import { Field, Select, Switch, TextInput } from "../ui/Field"
import { StatusBadge } from "../ui/StatusBadge"
import { EmptyBlock, ErrorBlock, FormMessage, LoadingRows } from "../ui/States"
import { useAsyncData } from "../hooks/useAsyncData"
import { apiSend } from "../api"
import { EXCEPTION_TYPE_LABEL, WEEKDAY_LABEL } from "../labels"
import { formatDateLabel, todayIsoDate } from "../format"
import styles from "./ScheduleScreen.module.css"

const DEFAULT_INTERVAL: TimeRange = { start: "09:00", end: "18:00" }
const DEFAULT_BREAK: TimeRange = { start: "13:00", end: "14:00" }

export function ScheduleScreen() {
  const { data, error, isLoading, reload } =
    useAsyncData<Schedule>("/api/dashboard/schedule")
  const vacations = useAsyncData<VacationPeriod[]>("/api/dashboard/vacations")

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
    <>
      <PageHeader
        title="Расписание"
        description="Агент предлагает пациентам только то время, которое указано здесь."
        action={
          <div className={styles.headerActions}>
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
              {isSaving ? "Сохраняем…" : "Сохранить расписание"}
            </Button>
          </div>
        }
      />

      <div className={styles.appointments}>
        <AppointmentsPanel
          rules={rules}
          exceptions={exceptions}
          vacations={vacations.data ?? []}
        />
      </div>

      {error ? <ErrorBlock message={error} onRetry={reload} /> : null}
      {isLoading && !rules ? (
        <LoadingRows rows={4} label="Загружаем рабочие часы…" />
      ) : null}

      {rules ? (
        <div className={styles.page}>
          <div className={styles.status} aria-live="polite">
            {saveError ? (
              <FormMessage tone="danger">{saveError}</FormMessage>
            ) : null}
            {isSaved && !isDirty ? (
              <FormMessage tone="success">Расписание сохранено.</FormMessage>
            ) : null}
            {isDirty && !saveError ? (
              <p className={styles.dirtyHint}>
                Есть несохраненные изменения. Агент увидит их после сохранения.
              </p>
            ) : null}
          </div>

          <Panel
            title="Рабочие дни"
            description="Время приема и перерывы для каждого дня недели."
          >
            <div className={styles.days}>
              {rules.map((rule) => (
                <DayRuleCard
                  key={rule.weekday}
                  rule={rule}
                  onChange={(patch) => updateRule(rule.weekday, patch)}
                />
              ))}
            </div>
          </Panel>

          <VacationsPanel vacations={vacations} />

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
    </>
  )
}

function DayRuleCard({
  rule,
  onChange,
}: {
  rule: AvailabilityRule
  onChange: (patch: Partial<AvailabilityRule>) => void
}) {
  const interval = rule.intervals[0] ?? DEFAULT_INTERVAL
  const dayName = WEEKDAY_LABEL[rule.weekday]

  return (
    <fieldset className={styles.day}>
      <legend className={styles.dayLegend}>{dayName}</legend>

      <Switch
        id={`working-${rule.weekday}`}
        checked={rule.isWorkingDay}
        label="Рабочий день"
        onChange={(checked) =>
          onChange({
            isWorkingDay: checked,
            intervals: checked
              ? rule.intervals.length
                ? rule.intervals
                : [DEFAULT_INTERVAL]
              : rule.intervals,
          })
        }
      />

      {rule.isWorkingDay ? (
        <>
          <div className={styles.timeRow}>
            <Field label="Начало" htmlFor={`start-${rule.weekday}`}>
              <TextInput
                id={`start-${rule.weekday}`}
                type="time"
                step={900}
                value={interval.start}
                onChange={(event) =>
                  onChange({
                    intervals: [{ ...interval, start: event.target.value }],
                  })
                }
              />
            </Field>
            <Field label="Конец" htmlFor={`end-${rule.weekday}`}>
              <TextInput
                id={`end-${rule.weekday}`}
                type="time"
                step={900}
                value={interval.end}
                onChange={(event) =>
                  onChange({
                    intervals: [{ ...interval, end: event.target.value }],
                  })
                }
              />
            </Field>
          </div>

          <fieldset className={styles.breaks}>
            <legend className={styles.breaksTitle}>Перерывы</legend>
            {rule.breaks.length === 0 ? (
              <p className={styles.breaksEmpty}>Без перерывов</p>
            ) : (
              <ul className={styles.breakList}>
                {rule.breaks.map((item, index) => (
                  <li className={styles.breakRow} key={`${rule.weekday}-${index}`}>
                    <Field
                      label="Начало"
                      htmlFor={`break-start-${rule.weekday}-${index}`}
                    >
                      <TextInput
                        id={`break-start-${rule.weekday}-${index}`}
                        type="time"
                        step={900}
                        aria-label={`Начало перерыва ${index + 1}, ${dayName}`}
                        value={item.start}
                        onChange={(event) =>
                          onChange({
                            breaks: rule.breaks.map((current, position) =>
                              position === index
                                ? { ...current, start: event.target.value }
                                : current
                            ),
                          })
                        }
                      />
                    </Field>
                    <Field
                      label="Конец"
                      htmlFor={`break-end-${rule.weekday}-${index}`}
                    >
                      <TextInput
                        id={`break-end-${rule.weekday}-${index}`}
                        type="time"
                        step={900}
                        aria-label={`Конец перерыва ${index + 1}, ${dayName}`}
                        value={item.end}
                        onChange={(event) =>
                          onChange({
                            breaks: rule.breaks.map((current, position) =>
                              position === index
                                ? { ...current, end: event.target.value }
                                : current
                            ),
                          })
                        }
                      />
                    </Field>
                    <IconButton
                      label={`Удалить перерыв ${item.start}–${item.end}, ${dayName}`}
                      icon={<Trash2 size={18} aria-hidden="true" />}
                      tone="danger"
                      onClick={() =>
                        onChange({
                          breaks: rule.breaks.filter(
                            (_current, position) => position !== index
                          ),
                        })
                      }
                    />
                  </li>
                ))}
              </ul>
            )}

            <Button
              variant="ghost"
              icon={<Plus size={18} aria-hidden="true" />}
              onClick={() => onChange({ breaks: [...rule.breaks, DEFAULT_BREAK] })}
            >
              Добавить перерыв
            </Button>
          </fieldset>
        </>
      ) : (
        <p className={styles.dayOff}>Приемов нет — агент не предложит это время.</p>
      )}
    </fieldset>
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
