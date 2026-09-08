"use client"

import { useState } from "react"
import { CircleAlert, ListChecks, Pencil, Plus } from "lucide-react"
import type { ClinicProfile, PriceType, Service, ServiceInput } from "@/lib/types"
import { PageHeader } from "../layout/PageHeader"
import { Panel } from "../ui/Panel"
import { Button } from "../ui/Button"
import { Field, Select, Switch, TextArea, TextInput } from "../ui/Field"
import { StatusBadge } from "../ui/StatusBadge"
import { EmptyBlock, ErrorBlock, FormMessage, LoadingRows } from "../ui/States"
import { useAsyncData } from "../hooks/useAsyncData"
import { apiSend } from "../api"
import { formatDuration, formatPrice } from "../format"
import styles from "./ServicesScreen.module.css"

interface Draft {
  name: string
  description: string
  agentNotes: string
  isActive: boolean
  priceType: PriceType
  amount: string
  minAmount: string
  maxAmount: string
  durationMinutes: string
  currency: string
  referralName: string
  referralPhone: string
  referralMessage: string
}

const EMPTY_DRAFT: Draft = {
  name: "",
  description: "",
  agentNotes: "",
  isActive: true,
  priceType: "fixed",
  amount: "",
  minAmount: "",
  maxAmount: "",
  durationMinutes: "30",
  currency: "KZT",
  referralName: "",
  referralPhone: "",
  referralMessage: "",
}

function toDraft(service: Service): Draft {
  return {
    name: service.name,
    description: service.description,
    agentNotes: service.agentNotes ?? "",
    isActive: service.isActive,
    priceType: service.price.type,
    amount: service.price.amount?.toString() ?? "",
    minAmount: service.price.minAmount?.toString() ?? "",
    maxAmount: service.price.maxAmount?.toString() ?? "",
    durationMinutes: service.durationMinutes.toString(),
    currency: service.price.currency,
    referralName: service.referral?.specialistName ?? "",
    referralPhone: service.referral?.phone ?? "",
    referralMessage: service.referral?.message ?? "",
  }
}

function parseAmount(value: string): number | null {
  const normalized = value.replace(/\s/g, "").replace(",", ".")
  if (!normalized) return null
  const parsed = Number(normalized)
  return Number.isFinite(parsed) ? parsed : null
}

function validate(draft: Draft): string | null {
  if (!draft.name.trim()) return "Укажите название услуги."

  if (draft.isActive) {
    if (draft.priceType === "fixed" && parseAmount(draft.amount) === null) {
      return "Укажите цену — агент не имеет права называть цену, которой нет в каталоге."
    }
    if (
      draft.priceType === "range" &&
      parseAmount(draft.minAmount) === null &&
      parseAmount(draft.maxAmount) === null
    ) {
      return "Укажите хотя бы одну границу диапазона цены."
    }
    const min = parseAmount(draft.minAmount)
    const max = parseAmount(draft.maxAmount)
    if (draft.priceType === "range" && min !== null && max !== null && min > max) {
      return "Нижняя граница цены больше верхней."
    }
    if (!Number(draft.durationMinutes)) {
      return "Укажите длительность приема в минутах."
    }
    return null
  }

  if (!draft.referralMessage.trim()) {
    return "Добавьте текст направления — его отправит агент, если услуги нет."
  }
  if (!draft.referralName.trim() || !draft.referralPhone.trim()) {
    return "Укажите специалиста и телефон для направления."
  }
  return null
}

function toInput(draft: Draft): ServiceInput {
  return {
    name: draft.name.trim(),
    description: draft.description.trim(),
    agentNotes: draft.agentNotes.trim(),
    isActive: draft.isActive,
    price: {
      type: draft.priceType,
      amount: draft.priceType === "fixed" ? parseAmount(draft.amount) : null,
      minAmount: draft.priceType === "range" ? parseAmount(draft.minAmount) : null,
      maxAmount: draft.priceType === "range" ? parseAmount(draft.maxAmount) : null,
      currency: draft.currency,
    },
    durationMinutes: draft.isActive ? Number(draft.durationMinutes) || 0 : 0,
    referral: draft.isActive
      ? null
      : {
          specialistName: draft.referralName.trim(),
          phone: draft.referralPhone.trim(),
          message: draft.referralMessage.trim(),
        },
  }
}

export function ServicesScreen() {
  const { data, error, isLoading, reload, replace } =
    useAsyncData<Service[]>("/api/dashboard/services")
  const { data: clinic } = useAsyncData<ClinicProfile>("/api/dashboard/clinic")

  const [editingId, setEditingId] = useState<string | null>(null)
  const [draft, setDraft] = useState<Draft>(EMPTY_DRAFT)
  const [formError, setFormError] = useState<string | null>(null)
  const [isSaving, setIsSaving] = useState(false)
  const [savedName, setSavedName] = useState<string | null>(null)

  function startEdit(service: Service) {
    setEditingId(service.id)
    setDraft(toDraft(service))
    setFormError(null)
    setSavedName(null)
  }

  function startCreate() {
    setEditingId("new")
    setDraft(EMPTY_DRAFT)
    setFormError(null)
    setSavedName(null)
  }

  function cancelEdit() {
    setEditingId(null)
    setFormError(null)
  }

  async function handleSave() {
    const problem = validate(draft)
    if (problem) {
      setFormError(problem)
      return
    }

    setIsSaving(true)
    setFormError(null)
    try {
      const payload = toInput(draft)
      if (editingId === "new") {
        const created = await apiSend<Service>(
          "/api/dashboard/services",
          "POST",
          payload
        )
        replace([...(data ?? []), created])
      } else if (editingId) {
        const updated = await apiSend<Service>(
          `/api/dashboard/services/${editingId}`,
          "PATCH",
          payload
        )
        replace((data ?? []).map((item) => (item.id === updated.id ? updated : item)))
      }
      setSavedName(payload.name)
      setEditingId(null)
    } catch (cause) {
      setFormError(
        cause instanceof Error ? cause.message : "Не удалось сохранить услугу."
      )
    } finally {
      setIsSaving(false)
    }
  }

  return (
    <>
      <PageHeader
        title="Услуги и цены"
        description={
          clinic?.pricingMode === "per_staff"
            ? "Общий прайс клиники. У сотрудника со своей ценой агент назовет его цену, у остальных — эту. Если услуги нет, агент отправит утвержденное направление."
            : "Агент называет только эти цены. Если услуги нет — отправляет утвержденное направление."
        }
        action={
          <Button
            variant="primary"
            icon={<Plus size={18} aria-hidden="true" />}
            onClick={startCreate}
            disabled={editingId === "new"}
          >
            Добавить услугу
          </Button>
        }
      />

      {error ? <ErrorBlock message={error} onRetry={reload} /> : null}
      {isLoading && !data ? <LoadingRows rows={4} label="Загружаем услуги…" /> : null}

      {savedName ? (
        <div className={styles.savedMessage} aria-live="polite">
          <FormMessage tone="success">Услуга «{savedName}» сохранена.</FormMessage>
        </div>
      ) : null}

      {data ? (
        <div className={styles.list}>
          {editingId === "new" ? (
            <Panel title="Новая услуга">
              <ServiceForm
                draft={draft}
                onChange={setDraft}
                onSave={handleSave}
                onCancel={cancelEdit}
                isSaving={isSaving}
                error={formError}
                idPrefix="new"
              />
            </Panel>
          ) : null}

          {data.length === 0 && editingId !== "new" ? (
            <Panel title="Каталог услуг">
              <EmptyBlock
                icon={<ListChecks size={22} aria-hidden="true" />}
                title="Услуг пока нет"
                description="Добавьте услуги с ценами — без них агент не сможет отвечать на вопросы пациентов."
                action={
                  <Button
                    variant="primary"
                    icon={<Plus size={18} aria-hidden="true" />}
                    onClick={startCreate}
                  >
                    Добавить услугу
                  </Button>
                }
              />
            </Panel>
          ) : null}

          {data.map((service) =>
            editingId === service.id ? (
              <Panel key={service.id} title={`Редактирование: ${service.name}`}>
                <ServiceForm
                  draft={draft}
                  onChange={setDraft}
                  onSave={handleSave}
                  onCancel={cancelEdit}
                  isSaving={isSaving}
                  error={formError}
                  idPrefix={service.id}
                />
              </Panel>
            ) : (
              <article className={styles.card} key={service.id}>
                <div className={styles.cardHeader}>
                  <div className={styles.cardTitleBlock}>
                    <h2 className={styles.cardTitle}>{service.name}</h2>
                    <StatusBadge tone={service.isActive ? "success" : "neutral"}>
                      {service.isActive ? "Оказываем" : "Не оказываем"}
                    </StatusBadge>
                  </div>
                  <Button
                    icon={<Pencil size={18} aria-hidden="true" />}
                    onClick={() => startEdit(service)}
                  >
                    Изменить
                  </Button>
                </div>

                {service.description ? (
                  <p className={styles.cardDescription}>{service.description}</p>
                ) : null}

                {service.agentNotes ? (
                  <div className={styles.agentNotes}>
                    <p className={styles.agentNotesTitle}>Инструкция для агента</p>
                    <p className={styles.agentNotesText}>{service.agentNotes}</p>
                  </div>
                ) : null}

                {service.isActive ? (
                  <dl className={styles.facts}>
                    <div className={styles.fact}>
                      <dt className={styles.factLabel}>Цена</dt>
                      <dd className={styles.factValue}>
                        {formatPrice(service.price)}
                      </dd>
                    </div>
                    <div className={styles.fact}>
                      <dt className={styles.factLabel}>Длительность</dt>
                      <dd className={styles.factValue}>
                        {formatDuration(service.durationMinutes)}
                      </dd>
                    </div>
                  </dl>
                ) : (
                  <div className={styles.referral}>
                    <p className={styles.referralTitle}>
                      <CircleAlert size={16} aria-hidden="true" />
                      Направление вместо записи
                    </p>
                    {service.referral ? (
                      <>
                        <p className={styles.referralSpecialist}>
                          {service.referral.specialistName} ·{" "}
                          {service.referral.phone}
                        </p>
                        <p className={styles.referralMessage}>
                          {service.referral.message}
                        </p>
                      </>
                    ) : (
                      <p className={styles.referralMissing}>
                        Направление не задано — агент передаст диалог администратору.
                      </p>
                    )}
                  </div>
                )}
              </article>
            )
          )}
        </div>
      ) : null}
    </>
  )
}

function ServiceForm({
  draft,
  onChange,
  onSave,
  onCancel,
  isSaving,
  error,
  idPrefix,
}: {
  draft: Draft
  onChange: (draft: Draft) => void
  onSave: () => void
  onCancel: () => void
  isSaving: boolean
  error: string | null
  idPrefix: string
}) {
  const update = (patch: Partial<Draft>) => onChange({ ...draft, ...patch })

  return (
    <div className={styles.form}>
      <Field label="Название услуги" htmlFor={`${idPrefix}-name`}>
        <TextInput
          id={`${idPrefix}-name`}
          value={draft.name}
          onChange={(event) => update({ name: event.target.value })}
        />
      </Field>

      <Field
        label="Описание для пациента"
        htmlFor={`${idPrefix}-description`}
        hint="Короткий текст об услуге: его агент может пересказать в переписке"
      >
        <TextArea
          id={`${idPrefix}-description`}
          className={styles.shortText}
          value={draft.description}
          aria-describedby={`${idPrefix}-description-hint`}
          onChange={(event) => update({ description: event.target.value })}
        />
      </Field>

      <Field
        label="Инструкция для агента"
        htmlFor={`${idPrefix}-agent-notes`}
        hint="Видна только вам и агенту. Например: когда предлагать услугу, о чем предупредить, что уточнить у пациента"
      >
        <TextArea
          id={`${idPrefix}-agent-notes`}
          className={styles.shortText}
          value={draft.agentNotes}
          aria-describedby={`${idPrefix}-agent-notes-hint`}
          onChange={(event) => update({ agentNotes: event.target.value })}
        />
      </Field>

      <div className={styles.formSwitch}>
        <Switch
          id={`${idPrefix}-active`}
          checked={draft.isActive}
          label="Клиника оказывает услугу"
          description={
            draft.isActive
              ? "Агент назовет цену и предложит свободное время."
              : "Агент отправит направление к другому специалисту."
          }
          onChange={(checked) => update({ isActive: checked })}
        />
      </div>

      {draft.isActive ? (
        <>
          <div className={styles.formRow}>
            <Field label="Тип цены" htmlFor={`${idPrefix}-price-type`}>
              <Select
                id={`${idPrefix}-price-type`}
                value={draft.priceType}
                onChange={(event) =>
                  update({ priceType: event.target.value as PriceType })
                }
              >
                <option value="fixed">Фиксированная</option>
                <option value="range">Диапазон</option>
              </Select>
            </Field>

            {draft.priceType === "fixed" ? (
              <Field label="Цена, ₸" htmlFor={`${idPrefix}-amount`}>
                <TextInput
                  id={`${idPrefix}-amount`}
                  inputMode="numeric"
                  value={draft.amount}
                  onChange={(event) => update({ amount: event.target.value })}
                />
              </Field>
            ) : (
              <>
                <Field label="Цена от, ₸" htmlFor={`${idPrefix}-min`}>
                  <TextInput
                    id={`${idPrefix}-min`}
                    inputMode="numeric"
                    value={draft.minAmount}
                    onChange={(event) => update({ minAmount: event.target.value })}
                  />
                </Field>
                <Field label="Цена до, ₸" htmlFor={`${idPrefix}-max`}>
                  <TextInput
                    id={`${idPrefix}-max`}
                    inputMode="numeric"
                    value={draft.maxAmount}
                    onChange={(event) => update({ maxAmount: event.target.value })}
                  />
                </Field>
              </>
            )}

            <Field label="Длительность, мин" htmlFor={`${idPrefix}-duration`}>
              <TextInput
                id={`${idPrefix}-duration`}
                inputMode="numeric"
                value={draft.durationMinutes}
                onChange={(event) =>
                  update({ durationMinutes: event.target.value })
                }
              />
            </Field>
          </div>
        </>
      ) : (
        <div className={styles.formRow}>
          <Field label="Специалист или клиника" htmlFor={`${idPrefix}-referral-name`}>
            <TextInput
              id={`${idPrefix}-referral-name`}
              value={draft.referralName}
              onChange={(event) => update({ referralName: event.target.value })}
            />
          </Field>
          <Field label="Телефон" htmlFor={`${idPrefix}-referral-phone`}>
            <TextInput
              id={`${idPrefix}-referral-phone`}
              type="tel"
              value={draft.referralPhone}
              onChange={(event) => update({ referralPhone: event.target.value })}
            />
          </Field>
          <div className={styles.formWide}>
            <Field
              label="Текст направления"
              htmlFor={`${idPrefix}-referral-message`}
              hint="Именно этот текст агент отправит пациенту"
            >
              <TextArea
                id={`${idPrefix}-referral-message`}
                value={draft.referralMessage}
                aria-describedby={`${idPrefix}-referral-message-hint`}
                onChange={(event) =>
                  update({ referralMessage: event.target.value })
                }
              />
            </Field>
          </div>
        </div>
      )}

      {error ? <FormMessage tone="danger">{error}</FormMessage> : null}

      <div className={styles.formActions}>
        <Button variant="primary" onClick={onSave} isBusy={isSaving}>
          {isSaving ? "Сохраняем…" : "Сохранить услугу"}
        </Button>
        <Button variant="ghost" onClick={onCancel} disabled={isSaving}>
          Отменить
        </Button>
      </div>
    </div>
  )
}
