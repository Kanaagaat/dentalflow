"use client"

import { useEffect, useState } from "react"
import { Plus, Trash2 } from "lucide-react"
import type {
  AvailabilityException,
  AvailabilityRule,
  Schedule,
  TimeRange,
  VacationPeriod,
  Weekday,
} from "@/lib/types"
import { PageHeader } from "../layout/PageHeader"
import { AppointmentsPanel } from "./AppointmentsPanel"
import { TimeOffPanel } from "./TimeOffPanel"
import { Panel } from "../ui/Panel"
import { Button, IconButton } from "../ui/Button"
import { Field, Switch, TextInput } from "../ui/Field"
import { ErrorBlock, FormMessage, LoadingRows } from "../ui/States"
import { useAsyncData } from "../hooks/useAsyncData"
import { apiSend } from "../api"
import { WEEKDAY_LABEL } from "../labels"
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

          <TimeOffPanel
            exceptions={exceptions}
            vacations={vacations}
            onExceptionAdd={(exception) =>
              setExceptions((previous) =>
                [...previous, exception].sort((a, b) => a.date.localeCompare(b.date))
              )
            }
            onExceptionDelete={(id) =>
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
