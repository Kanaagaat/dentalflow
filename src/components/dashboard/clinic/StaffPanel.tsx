"use client"

import { useState } from "react"
import { Pencil, Plus, Trash2, Users } from "lucide-react"
import type {
  AvailabilityRule,
  PriceType,
  PricingMode,
  ScheduleMode,
  Service,
  ServicePrice,
  StaffInput,
  StaffMember,
  Weekday,
} from "@/lib/types"
import { Panel } from "../ui/Panel"
import { Button, IconButton } from "../ui/Button"
import { Field, RadioOption, Select, Switch, TextInput } from "../ui/Field"
import { StatusBadge } from "../ui/StatusBadge"
import { EmptyBlock, FormMessage, LoadingRows } from "../ui/States"
import { WeekScheduleEditor, emptyWeek } from "../schedule/WeekScheduleEditor"
import type { AsyncData } from "../hooks/useAsyncData"
import { apiSend } from "../api"
import { formatDuration, formatPrice } from "../format"
import styles from "./StaffPanel.module.css"

/**
 * Цена и длительность услуги у сотрудника в виде полей формы.
 *
 * `enabled` — отмечена ли услуга. `ownPrice` — своя цена или общая клиники:
 * это разные вещи, и хранить их одним полем нельзя, иначе «оказывает по цене
 * клиники» было бы неотличимо от «не оказывает».
 */
interface ServiceDraft {
  enabled: boolean
  ownPrice: boolean
  priceType: PriceType
  amount: string
  minAmount: string
  maxAmount: string
  duration: string
}

interface StaffDraft {
  firstName: string
  lastName: string
  specialty: string
  isActive: boolean
  scheduleMode: ScheduleMode
  schedule: AvailabilityRule[]
  services: Record<string, ServiceDraft>
}

function emptyServiceDraft(): ServiceDraft {
  return {
    enabled: false,
    ownPrice: false,
    priceType: "fixed",
    amount: "",
    minAmount: "",
    maxAmount: "",
    duration: "",
  }
}

function emptyDraft(): StaffDraft {
  return {
    firstName: "",
    lastName: "",
    specialty: "",
    isActive: true,
    scheduleMode: "clinic",
    schedule: emptyWeek(),
    services: {},
  }
}

function toDraft(staff: StaffMember): StaffDraft {
  const services: Record<string, ServiceDraft> = {}
  for (const rate of staff.services) {
    services[rate.serviceId] = {
      enabled: true,
      ownPrice: rate.price !== null,
      priceType: rate.price?.type ?? "fixed",
      amount: rate.price?.amount?.toString() ?? "",
      minAmount: rate.price?.minAmount?.toString() ?? "",
      maxAmount: rate.price?.maxAmount?.toString() ?? "",
      duration: rate.durationMinutes?.toString() ?? "",
    }
  }
  return {
    firstName: staff.firstName,
    lastName: staff.lastName,
    specialty: staff.specialty,
    isActive: staff.isActive,
    scheduleMode: staff.scheduleMode,
    schedule: staff.schedule,
    services,
  }
}

function parseAmount(value: string): number | null {
  const normalized = value.replace(/\s/g, "").replace(",", ".")
  if (!normalized) return null
  const parsed = Number(normalized)
  return Number.isFinite(parsed) ? parsed : null
}

function toPrice(draft: ServiceDraft): ServicePrice | null {
  if (!draft.ownPrice) return null
  return {
    type: draft.priceType,
    amount: draft.priceType === "fixed" ? parseAmount(draft.amount) : null,
    minAmount: draft.priceType === "range" ? parseAmount(draft.minAmount) : null,
    maxAmount: draft.priceType === "range" ? parseAmount(draft.maxAmount) : null,
    currency: "KZT",
  }
}

function toInput(draft: StaffDraft): StaffInput {
  return {
    firstName: draft.firstName.trim(),
    lastName: draft.lastName.trim(),
    specialty: draft.specialty.trim(),
    isActive: draft.isActive,
    scheduleMode: draft.scheduleMode,
    schedule: draft.schedule,
    services: Object.entries(draft.services)
      .filter(([, item]) => item.enabled)
      .map(([serviceId, item]) => ({
        serviceId,
        // Цена сохраняется и при общем прайсе клиники, хотя поля скрыты: правка
        // сотрудника в режиме «одна цена на клинику» не должна стирать цены,
        // которые вернутся при переключении режима обратно.
        price: toPrice(item),
        durationMinutes: item.duration ? Number(item.duration) : null,
      })),
  }
}

function validate(draft: StaffDraft, pricingMode: PricingMode): string | null {
  if (!draft.firstName.trim()) return "Укажите имя сотрудника."

  for (const item of Object.values(draft.services)) {
    if (!item.enabled) continue
    if (item.duration) {
      const duration = Number(item.duration)
      if (!Number.isInteger(duration) || duration < 15 || duration > 240) {
        return "Длительность приема указывается в минутах, от 15 до 240."
      }
    }
    if (pricingMode !== "per_staff" || !item.ownPrice) continue
    if (item.priceType === "fixed" && parseAmount(item.amount) === null) {
      return "Укажите цену услуги или оставьте цену клиники."
    }
    const min = parseAmount(item.minAmount)
    const max = parseAmount(item.maxAmount)
    if (item.priceType === "range" && min === null && max === null) {
      return "Укажите хотя бы одну границу диапазона цены."
    }
    if (item.priceType === "range" && min !== null && max !== null && min > max) {
      return "Нижняя граница цены больше верхней."
    }
  }
  return null
}

/** Тот же порядок, что и в хранилище: по фамилии, затем по имени. */
function sortStaff(list: StaffMember[]): StaffMember[] {
  return list.toSorted(
    (left, right) =>
      left.lastName.localeCompare(right.lastName, "ru") ||
      left.firstName.localeCompare(right.firstName, "ru")
  )
}

function fullName(staff: StaffMember | StaffDraft): string {
  return [staff.firstName, staff.lastName]
    .map((part) => part.trim())
    .filter(Boolean)
    .join(" ")
}

export function StaffPanel({
  staff,
  services,
  pricingMode,
  clinicWeek,
}: {
  staff: AsyncData<StaffMember[]>
  services: AsyncData<Service[]>
  pricingMode: PricingMode
  clinicWeek: AvailabilityRule[] | null
}) {
  const [editingId, setEditingId] = useState<string | null>(null)
  const [draft, setDraft] = useState<StaffDraft>(emptyDraft())
  const [formError, setFormError] = useState<string | null>(null)
  const [isSaving, setIsSaving] = useState(false)
  const [savedName, setSavedName] = useState<string | null>(null)
  const [removingId, setRemovingId] = useState<string | null>(null)

  const catalog = (services.data ?? []).filter((item) => item.isActive)
  const list = staff.data ?? []

  function startCreate() {
    setEditingId("new")
    setDraft(emptyDraft())
    setFormError(null)
    setSavedName(null)
  }

  function startEdit(member: StaffMember) {
    setEditingId(member.id)
    setDraft(toDraft(member))
    setFormError(null)
    setSavedName(null)
  }

  /** Копирует услуги, цены и расписание у другого сотрудника. */
  function copyFrom(sourceId: string) {
    const source = list.find((item) => item.id === sourceId)
    if (!source) return
    const copied = toDraft(source)
    setDraft((previous) => ({
      ...previous,
      specialty: previous.specialty || copied.specialty,
      scheduleMode: copied.scheduleMode,
      schedule: copied.schedule,
      services: copied.services,
    }))
  }

  async function handleSave() {
    const problem = validate(draft, pricingMode)
    if (problem) {
      setFormError(problem)
      return
    }

    setIsSaving(true)
    setFormError(null)
    try {
      const payload = toInput(draft)
      if (editingId === "new") {
        const created = await apiSend<StaffMember>(
          "/api/dashboard/staff",
          "POST",
          payload
        )
        staff.replace(sortStaff([...list, created]))
      } else if (editingId) {
        const updated = await apiSend<StaffMember>(
          `/api/dashboard/staff/${editingId}`,
          "PATCH",
          payload
        )
        staff.replace(
          sortStaff(list.map((item) => (item.id === updated.id ? updated : item)))
        )
      }
      setSavedName(fullName(draft) || "Сотрудник")
      setEditingId(null)
    } catch (cause) {
      setFormError(
        cause instanceof Error ? cause.message : "Не удалось сохранить сотрудника."
      )
    } finally {
      setIsSaving(false)
    }
  }

  async function handleDelete(member: StaffMember) {
    setRemovingId(member.id)
    setFormError(null)
    try {
      await apiSend(`/api/dashboard/staff/${member.id}`, "DELETE")
      staff.replace(list.filter((item) => item.id !== member.id))
      if (editingId === member.id) setEditingId(null)
    } catch (cause) {
      setFormError(
        cause instanceof Error ? cause.message : "Не удалось удалить сотрудника."
      )
    } finally {
      setRemovingId(null)
    }
  }

  return (
    <Panel
      title="Сотрудники"
      description={
        list.length === 0
          ? "Пока сотрудников нет: агент предлагает время по общему расписанию клиники."
          : `${list.length} ${plural(list.length, "сотрудник", "сотрудника", "сотрудников")}. У каждого свои услуги и часы приема.`
      }
      action={
        <Button
          variant="primary"
          icon={<Plus size={18} aria-hidden="true" />}
          onClick={startCreate}
          disabled={editingId === "new"}
        >
          Добавить сотрудника
        </Button>
      }
    >
      {staff.isLoading && !staff.data ? (
        <LoadingRows rows={2} label="Загружаем сотрудников…" />
      ) : null}

      {savedName ? (
        <div className={styles.saved} aria-live="polite">
          <FormMessage tone="success">Сотрудник «{savedName}» сохранен.</FormMessage>
        </div>
      ) : null}

      {formError && editingId === null ? (
        <div className={styles.saved}>
          <FormMessage tone="danger">{formError}</FormMessage>
        </div>
      ) : null}

      <div className={styles.list}>
        {editingId === "new" ? (
          <div className={styles.editor}>
            <h3 className={styles.editorTitle}>Новый сотрудник</h3>
            <StaffForm
              draft={draft}
              onChange={setDraft}
              onSave={handleSave}
              onCancel={() => setEditingId(null)}
              isSaving={isSaving}
              error={formError}
              catalog={catalog}
              pricingMode={pricingMode}
              clinicWeek={clinicWeek}
              copySources={list}
              onCopyFrom={copyFrom}
              idPrefix="staff-new"
            />
          </div>
        ) : null}

        {list.length === 0 && editingId !== "new" ? (
          <EmptyBlock
            icon={<Users size={22} aria-hidden="true" />}
            title="Сотрудников пока нет"
            description="Добавьте врачей, если у них разные услуги, цены или часы приема. Пока их нет, агент работает по общему расписанию клиники."
            action={
              <Button
                variant="primary"
                icon={<Plus size={18} aria-hidden="true" />}
                onClick={startCreate}
              >
                Добавить сотрудника
              </Button>
            }
          />
        ) : null}

        {list.map((member) =>
          editingId === member.id ? (
            <div className={styles.editor} key={member.id}>
              <h3 className={styles.editorTitle}>
                Редактирование: {fullName(member) || "сотрудник"}
              </h3>
              <StaffForm
                draft={draft}
                onChange={setDraft}
                onSave={handleSave}
                onCancel={() => setEditingId(null)}
                isSaving={isSaving}
                error={formError}
                catalog={catalog}
                pricingMode={pricingMode}
                clinicWeek={clinicWeek}
                copySources={list.filter((item) => item.id !== member.id)}
                onCopyFrom={copyFrom}
                idPrefix={`staff-${member.id}`}
              />
            </div>
          ) : (
            <article className={styles.card} key={member.id}>
              <div className={styles.cardHeader}>
                <div className={styles.cardTitleBlock}>
                  <h3 className={styles.cardTitle}>{fullName(member) || "Без имени"}</h3>
                  {member.specialty ? (
                    <span className={styles.specialty}>{member.specialty}</span>
                  ) : null}
                  <StatusBadge tone={member.isActive ? "success" : "neutral"}>
                    {member.isActive ? "Принимает" : "Не принимает"}
                  </StatusBadge>
                </div>
                <div className={styles.cardActions}>
                  <Button
                    icon={<Pencil size={18} aria-hidden="true" />}
                    onClick={() => startEdit(member)}
                  >
                    Изменить
                  </Button>
                  <IconButton
                    label={`Удалить сотрудника ${fullName(member) || "без имени"}`}
                    icon={<Trash2 size={18} aria-hidden="true" />}
                    tone="danger"
                    disabled={removingId === member.id}
                    onClick={() => handleDelete(member)}
                  />
                </div>
              </div>

              <dl className={styles.facts}>
                <div>
                  <dt className={styles.factLabel}>Расписание</dt>
                  <dd className={styles.factValue}>
                    {member.scheduleMode === "custom" ? "Свое" : "Часы клиники"}
                  </dd>
                </div>
                <div>
                  <dt className={styles.factLabel}>Услуги</dt>
                  <dd className={styles.factValue}>
                    {member.services.length === 0
                      ? "Все услуги клиники"
                      : `${member.services.length} ${plural(member.services.length, "услуга", "услуги", "услуг")}`}
                  </dd>
                </div>
              </dl>

              {pricingMode === "per_staff" && member.services.length > 0 ? (
                <ul className={styles.priceList}>
                  {member.services.map((rate) => {
                    const service = catalog.find((item) => item.id === rate.serviceId)
                    if (!service) return null
                    const price = rate.price ?? service.price
                    return (
                      <li className={styles.priceRow} key={rate.serviceId}>
                        <span className={styles.priceName}>{service.name}</span>
                        <span className={styles.priceValue}>
                          {formatPrice(price)}
                          {rate.price ? null : (
                            <span className={styles.priceHint}> · цена клиники</span>
                          )}
                          {" · "}
                          {formatDuration(rate.durationMinutes ?? service.durationMinutes)}
                        </span>
                      </li>
                    )
                  })}
                </ul>
              ) : null}
            </article>
          )
        )}
      </div>
    </Panel>
  )
}

function plural(value: number, one: string, few: string, many: string): string {
  const mod10 = value % 10
  const mod100 = value % 100
  if (mod10 === 1 && mod100 !== 11) return one
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 10 || mod100 >= 20)) return few
  return many
}

function StaffForm({
  draft,
  onChange,
  onSave,
  onCancel,
  isSaving,
  error,
  catalog,
  pricingMode,
  clinicWeek,
  copySources,
  onCopyFrom,
  idPrefix,
}: {
  draft: StaffDraft
  onChange: (draft: StaffDraft) => void
  onSave: () => void
  onCancel: () => void
  isSaving: boolean
  error: string | null
  catalog: Service[]
  pricingMode: PricingMode
  clinicWeek: AvailabilityRule[] | null
  copySources: StaffMember[]
  onCopyFrom: (id: string) => void
  idPrefix: string
}) {
  const update = (patch: Partial<StaffDraft>) => onChange({ ...draft, ...patch })

  function updateService(serviceId: string, patch: Partial<ServiceDraft>) {
    const current = draft.services[serviceId] ?? emptyServiceDraft()
    onChange({
      ...draft,
      services: { ...draft.services, [serviceId]: { ...current, ...patch } },
    })
  }

  function updateRule(weekday: Weekday, patch: Partial<AvailabilityRule>) {
    update({
      schedule: draft.schedule.map((rule) =>
        rule.weekday === weekday ? { ...rule, ...patch } : rule
      ),
    })
  }

  const selectedCount = Object.values(draft.services).filter((item) => item.enabled).length

  return (
    <div className={styles.form}>
      <div className={styles.formRow}>
        <Field label="Имя" htmlFor={`${idPrefix}-first-name`}>
          <TextInput
            id={`${idPrefix}-first-name`}
            value={draft.firstName}
            onChange={(event) => update({ firstName: event.target.value })}
          />
        </Field>
        <Field label="Фамилия" htmlFor={`${idPrefix}-last-name`}>
          <TextInput
            id={`${idPrefix}-last-name`}
            value={draft.lastName}
            onChange={(event) => update({ lastName: event.target.value })}
          />
        </Field>
        <Field
          label="Специальность"
          htmlFor={`${idPrefix}-specialty`}
          hint="Например: терапевт, ортодонт, гигиенист"
        >
          <TextInput
            id={`${idPrefix}-specialty`}
            value={draft.specialty}
            aria-describedby={`${idPrefix}-specialty-hint`}
            onChange={(event) => update({ specialty: event.target.value })}
          />
        </Field>
      </div>

      {copySources.length > 0 ? (
        <Field
          label="Взять услуги и цены у сотрудника"
          htmlFor={`${idPrefix}-copy`}
          hint="Скопирует отмеченные услуги, цены и расписание. После этого их можно изменить"
        >
          <Select
            id={`${idPrefix}-copy`}
            defaultValue=""
            aria-describedby={`${idPrefix}-copy-hint`}
            onChange={(event) => {
              if (event.target.value) onCopyFrom(event.target.value)
            }}
          >
            <option value="">Не копировать</option>
            {copySources.map((item) => (
              <option key={item.id} value={item.id}>
                {[item.firstName, item.lastName].filter(Boolean).join(" ")}
                {item.specialty ? ` — ${item.specialty}` : ""}
              </option>
            ))}
          </Select>
        </Field>
      ) : null}

      <div className={styles.switchRow}>
        <Switch
          id={`${idPrefix}-active`}
          checked={draft.isActive}
          label="Принимает пациентов"
          description={
            draft.isActive
              ? "Агент предлагает время этого сотрудника."
              : "Агент не предлагает его время и не записывает к нему."
          }
          onChange={(checked) => update({ isActive: checked })}
        />
      </div>

      <fieldset className={styles.modeGroup}>
        <legend className={styles.modeLegend}>Расписание</legend>
        <RadioOption
          name={`${idPrefix}-schedule-mode`}
          value="clinic"
          checked={draft.scheduleMode === "clinic"}
          label="Часы клиники"
          description="Принимает в общие часы работы клиники."
          onChange={() => update({ scheduleMode: "clinic" })}
        />
        <RadioOption
          name={`${idPrefix}-schedule-mode`}
          value="custom"
          checked={draft.scheduleMode === "custom"}
          label="Свое расписание"
          description="Свои дни и часы приема. Общие часы клиники на него не действуют."
          onChange={() =>
            update({
              scheduleMode: "custom",
              // Своя неделя начинается с копии клиники: заполнять семь дней
              // с нуля ради «как у клиники, но без пятницы» незачем.
              schedule: draft.schedule.some((rule) => rule.isWorkingDay)
                ? draft.schedule
                : clinicWeek ?? draft.schedule,
            })
          }
        />
      </fieldset>

      {draft.scheduleMode === "custom" ? (
        <WeekScheduleEditor
          rules={draft.schedule}
          idPrefix={`${idPrefix}-week`}
          onChange={updateRule}
        />
      ) : null}

      <fieldset className={styles.services}>
        <legend className={styles.modeLegend}>Услуги сотрудника</legend>
        {catalog.length === 0 ? (
          <p className={styles.servicesEmpty}>
            В каталоге нет активных услуг. Добавьте их в разделе «Услуги и цены».
          </p>
        ) : (
          <>
            <p className={styles.servicesHint}>
              {selectedCount === 0
                ? "Ничего не отмечено — сотрудник оказывает все услуги клиники."
                : `Отмечено услуг: ${selectedCount}. Агент предложит запись к нему только на них.`}
            </p>
            <ul className={styles.serviceList}>
              {catalog.map((service) => {
                const item = draft.services[service.id] ?? emptyServiceDraft()
                const rowId = `${idPrefix}-service-${service.id}`
                return (
                  <li className={styles.serviceRow} key={service.id}>
                    <label className={styles.serviceCheck} htmlFor={rowId}>
                      <input
                        id={rowId}
                        type="checkbox"
                        checked={item.enabled}
                        onChange={(event) =>
                          updateService(service.id, { enabled: event.target.checked })
                        }
                      />
                      <span className={styles.serviceName}>{service.name}</span>
                      <span className={styles.serviceBase}>
                        {formatPrice(service.price)} ·{" "}
                        {formatDuration(service.durationMinutes)}
                      </span>
                    </label>

                    {item.enabled ? (
                      <div className={styles.serviceFields}>
                        {pricingMode === "per_staff" ? (
                          <Field label="Цена" htmlFor={`${rowId}-source`}>
                            <Select
                              id={`${rowId}-source`}
                              value={item.ownPrice ? "own" : "clinic"}
                              onChange={(event) =>
                                updateService(service.id, {
                                  ownPrice: event.target.value === "own",
                                })
                              }
                            >
                              <option value="clinic">Как в прайсе клиники</option>
                              <option value="own">Своя цена</option>
                            </Select>
                          </Field>
                        ) : null}

                        {pricingMode === "per_staff" && item.ownPrice ? (
                          <>
                            <Field label="Тип цены" htmlFor={`${rowId}-type`}>
                              <Select
                                id={`${rowId}-type`}
                                value={item.priceType}
                                onChange={(event) =>
                                  updateService(service.id, {
                                    priceType: event.target.value as PriceType,
                                  })
                                }
                              >
                                <option value="fixed">Фиксированная</option>
                                <option value="range">Диапазон</option>
                              </Select>
                            </Field>
                            {item.priceType === "fixed" ? (
                              <Field label="Цена, ₸" htmlFor={`${rowId}-amount`}>
                                <TextInput
                                  id={`${rowId}-amount`}
                                  inputMode="numeric"
                                  value={item.amount}
                                  onChange={(event) =>
                                    updateService(service.id, {
                                      amount: event.target.value,
                                    })
                                  }
                                />
                              </Field>
                            ) : (
                              <>
                                <Field label="Цена от, ₸" htmlFor={`${rowId}-min`}>
                                  <TextInput
                                    id={`${rowId}-min`}
                                    inputMode="numeric"
                                    value={item.minAmount}
                                    onChange={(event) =>
                                      updateService(service.id, {
                                        minAmount: event.target.value,
                                      })
                                    }
                                  />
                                </Field>
                                <Field label="Цена до, ₸" htmlFor={`${rowId}-max`}>
                                  <TextInput
                                    id={`${rowId}-max`}
                                    inputMode="numeric"
                                    value={item.maxAmount}
                                    onChange={(event) =>
                                      updateService(service.id, {
                                        maxAmount: event.target.value,
                                      })
                                    }
                                  />
                                </Field>
                              </>
                            )}
                          </>
                        ) : null}

                        <Field
                          label="Длительность, мин"
                          htmlFor={`${rowId}-duration`}
                          hint="Пусто — как в каталоге"
                        >
                          <TextInput
                            id={`${rowId}-duration`}
                            inputMode="numeric"
                            placeholder={service.durationMinutes.toString()}
                            value={item.duration}
                            aria-describedby={`${rowId}-duration-hint`}
                            onChange={(event) =>
                              updateService(service.id, { duration: event.target.value })
                            }
                          />
                        </Field>
                      </div>
                    ) : null}
                  </li>
                )
              })}
            </ul>
          </>
        )}
      </fieldset>

      {error ? <FormMessage tone="danger">{error}</FormMessage> : null}

      <div className={styles.formActions}>
        <Button variant="primary" onClick={onSave} isBusy={isSaving}>
          {isSaving ? "Сохраняем…" : "Сохранить сотрудника"}
        </Button>
        <Button variant="ghost" onClick={onCancel} disabled={isSaving}>
          Отменить
        </Button>
      </div>
    </div>
  )
}
