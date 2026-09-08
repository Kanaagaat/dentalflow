"use client"

import { Plus, Trash2 } from "lucide-react"
import type { AvailabilityRule, TimeRange, Weekday } from "@/lib/types"
import { Button, IconButton } from "../ui/Button"
import { Field, Switch, TextInput } from "../ui/Field"
import { WEEKDAY_LABEL } from "../labels"
import styles from "./WeekScheduleEditor.module.css"

export const DEFAULT_INTERVAL: TimeRange = { start: "09:00", end: "18:00" }
export const DEFAULT_BREAK: TimeRange = { start: "13:00", end: "14:00" }

/** Пустая неделя: все дни выходные. Стартовое значение для нового сотрудника. */
export function emptyWeek(): AvailabilityRule[] {
  return ([1, 2, 3, 4, 5, 6, 7] as Weekday[]).map((weekday) => ({
    weekday,
    isWorkingDay: false,
    intervals: [],
    breaks: [],
  }))
}

/**
 * Редактор рабочей недели.
 *
 * Один компонент на два экрана: часы клиники и часы конкретного врача. Пока это
 * был скрытый кусок экрана расписания, вторая копия для сотрудников означала бы
 * две формы, которые расходятся при первой же правке.
 *
 * `idPrefix` обязателен: на странице настроек таких редакторов несколько, и
 * совпавшие id полей ломают связь подписи с полем ввода.
 */
export function WeekScheduleEditor({
  rules,
  onChange,
  idPrefix,
}: {
  rules: AvailabilityRule[]
  onChange: (weekday: Weekday, patch: Partial<AvailabilityRule>) => void
  idPrefix: string
}) {
  return (
    <div className={styles.days}>
      {rules.map((rule) => (
        <DayRuleCard
          key={rule.weekday}
          rule={rule}
          idPrefix={idPrefix}
          onChange={(patch) => onChange(rule.weekday, patch)}
        />
      ))}
    </div>
  )
}

function DayRuleCard({
  rule,
  onChange,
  idPrefix,
}: {
  rule: AvailabilityRule
  onChange: (patch: Partial<AvailabilityRule>) => void
  idPrefix: string
}) {
  const interval = rule.intervals[0] ?? DEFAULT_INTERVAL
  const dayName = WEEKDAY_LABEL[rule.weekday]
  const id = (name: string) => `${idPrefix}-${name}-${rule.weekday}`

  return (
    <fieldset className={styles.day}>
      <legend className={styles.dayLegend}>{dayName}</legend>

      <Switch
        id={id("working")}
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
            <Field label="Начало" htmlFor={id("start")}>
              <TextInput
                id={id("start")}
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
            <Field label="Конец" htmlFor={id("end")}>
              <TextInput
                id={id("end")}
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
                    <Field label="Начало" htmlFor={id(`break-start-${index}`)}>
                      <TextInput
                        id={id(`break-start-${index}`)}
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
                    <Field label="Конец" htmlFor={id(`break-end-${index}`)}>
                      <TextInput
                        id={id(`break-end-${index}`)}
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
