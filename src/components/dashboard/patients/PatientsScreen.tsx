"use client"

import { useState } from "react"
import Link from "next/link"
import { MessagesSquare, Pencil, Phone, Plus, Search, Trash2, Users } from "lucide-react"
import type { Patient, PatientInput } from "@/lib/types"
import { birthDateProblem, EARLIEST_BIRTH_DATE, localDateKey } from "@/lib/data/birth-date"
import { phoneKey } from "@/lib/data/phone"
import { PageHeader } from "../layout/PageHeader"
import { Panel } from "../ui/Panel"
import { Button, IconButton } from "../ui/Button"
import { Field, TextArea, TextInput } from "../ui/Field"
import { StatusBadge } from "../ui/StatusBadge"
import { EmptyBlock, ErrorBlock, FormMessage, LoadingRows } from "../ui/States"
import { useAsyncData, useDebouncedValue } from "../hooks/useAsyncData"
import { apiSend } from "../api"
import { formatBirthDate, formatDayTime, formatVisitsCount } from "../format"
import { PATIENT_SOURCE_LABEL, PATIENT_SOURCE_TONE } from "../labels"
import styles from "./PatientsScreen.module.css"

interface Draft {
  name: string
  phone: string
  birthDate: string
  notes: string
}

const EMPTY_DRAFT: Draft = { name: "", phone: "", birthDate: "", notes: "" }

function toDraft(patient: Patient): Draft {
  return {
    name: patient.name,
    phone: patient.phone,
    birthDate: patient.birthDate ?? "",
    notes: patient.notes ?? "",
  }
}

function toInput(draft: Draft): PatientInput {
  return {
    name: draft.name.trim(),
    phone: draft.phone.trim(),
    birthDate: draft.birthDate.trim() || null,
    notes: draft.notes.trim() || null,
  }
}

function validate(draft: Draft): string | null {
  if (!draft.name.trim()) return "Укажите имя пациента."
  const digits = draft.phone.replace(/\D/g, "")
  if (digits.length < 10) {
    return "Укажите телефон полностью, например +7 700 123 45 67."
  }
  const birthDate = draft.birthDate.trim()
  const problem = birthDate ? birthDateProblem(birthDate, localDateKey()) : null
  if (problem) return `${problem}.`
  return null
}

export function PatientsScreen() {
  const [search, setSearch] = useState("")
  const debouncedSearch = useDebouncedValue(search.trim())
  const url = debouncedSearch
    ? `/api/dashboard/patients?query=${encodeURIComponent(debouncedSearch)}`
    : "/api/dashboard/patients"
  const { data, error, isLoading, reload, replace } = useAsyncData<Patient[]>(url)

  const [editingId, setEditingId] = useState<string | null>(null)
  const [draft, setDraft] = useState<Draft>(EMPTY_DRAFT)
  const [formError, setFormError] = useState<string | null>(null)
  const [isSaving, setIsSaving] = useState(false)
  const [savedName, setSavedName] = useState<string | null>(null)
  const [confirmId, setConfirmId] = useState<string | null>(null)
  const [deletingId, setDeletingId] = useState<string | null>(null)
  const [listError, setListError] = useState<string | null>(null)

  function startCreate() {
    setEditingId("new")
    setDraft(EMPTY_DRAFT)
    setFormError(null)
    setSavedName(null)
  }

  function startEdit(patient: Patient) {
    setEditingId(patient.id)
    setDraft(toDraft(patient))
    setFormError(null)
    setSavedName(null)
    setConfirmId(null)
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
        const created = await apiSend<Patient>("/api/dashboard/patients", "POST", payload)
        replace([...(data ?? []), created].toSorted((a, b) => a.name.localeCompare(b.name, "ru-RU")))
      } else if (editingId) {
        const updated = await apiSend<Patient>(
          `/api/dashboard/patients/${editingId}`,
          "PATCH",
          payload
        )
        // Строка заменяется по id, с которым её открыли: у собранной карточки
        // после первой правки id другой, и поиск по новому её не находил.
        replace((data ?? []).map((item) => (item.id === editingId ? updated : item)))
      }
      setSavedName(payload.name)
      setEditingId(null)
      // Список — объединение карточек, записей и диалогов, и одна правка может
      // его перестроить: смена номера сливает или разделяет людей. Точный
      // состав знает только сервер, поэтому после сохранения список
      // перечитывается, а не собирается на клиенте.
      reload()
    } catch (cause) {
      setFormError(
        cause instanceof Error ? cause.message : "Не удалось сохранить пациента."
      )
    } finally {
      setIsSaving(false)
    }
  }

  async function handleDelete(patient: Patient) {
    setDeletingId(patient.id)
    setListError(null)
    try {
      await apiSend<void>(`/api/dashboard/patients/${patient.id}`, "DELETE")
      replace((data ?? []).filter((item) => item.id !== patient.id))
      setConfirmId(null)
      // Удалённая карточка человека с записями вернётся собранной из них.
      reload()
    } catch (cause) {
      setListError(
        cause instanceof Error ? cause.message : "Не удалось удалить пациента."
      )
    } finally {
      setDeletingId(null)
    }
  }

  const patients = data ?? []

  return (
    <>
      <PageHeader
        title="Пациенты"
        description="Все клиенты клиники с телефонами и заметками. Кто писал в WhatsApp или записан на приём, появляется здесь сам; остальных можно добавить вручную."
        action={
          <Button
            variant="primary"
            icon={<Plus size={18} aria-hidden="true" />}
            onClick={startCreate}
            disabled={editingId === "new"}
          >
            Добавить пациента
          </Button>
        }
      />

      {error ? <ErrorBlock message={error} onRetry={reload} /> : null}
      {isLoading && !data ? <LoadingRows rows={4} label="Загружаем пациентов…" /> : null}

      {savedName ? (
        <div className={styles.savedMessage} aria-live="polite">
          <FormMessage tone="success">Карточка «{savedName}» сохранена.</FormMessage>
        </div>
      ) : null}

      {editingId === "new" ? (
        <div className={styles.formPanel}>
          <Panel title="Новый пациент">
            <PatientForm
              draft={draft}
              onChange={setDraft}
              onSave={handleSave}
              onCancel={() => setEditingId(null)}
              isSaving={isSaving}
              error={formError}
              idPrefix="new"
              submitLabel="Добавить пациента"
            />
          </Panel>
        </div>
      ) : null}

      {data ? (
        <Panel
          stickyHeader
          title="Список пациентов"
          description={
            patients.length ? `Всего: ${patients.length}` : undefined
          }
          action={
            <div className={styles.search}>
              <label className="visually-hidden" htmlFor="patient-search">
                Поиск по имени или телефону
              </label>
              <Search className={styles.searchIcon} size={18} aria-hidden="true" />
              <TextInput
                id="patient-search"
                type="search"
                className={styles.searchInput}
                placeholder="Имя или телефон"
                value={search}
                onChange={(event) => setSearch(event.target.value)}
              />
            </div>
          }
        >
          {listError ? <FormMessage tone="danger">{listError}</FormMessage> : null}

          {patients.length === 0 ? (
            <EmptyBlock
              icon={<Users size={22} aria-hidden="true" />}
              title={
                debouncedSearch ? "Никого не нашли" : "Пациентов пока нет"
              }
              description={
                debouncedSearch
                  ? "Проверьте имя или телефон — поиск ищет по обоим полям."
                  : "Добавьте первого пациента вручную или дождитесь обращения в WhatsApp: карточка появится сама."
              }
              action={
                debouncedSearch ? (
                  <Button onClick={() => setSearch("")}>Сбросить поиск</Button>
                ) : (
                  <Button
                    variant="primary"
                    icon={<Plus size={18} aria-hidden="true" />}
                    onClick={startCreate}
                  >
                    Добавить пациента
                  </Button>
                )
              }
            />
          ) : (
            <div className={styles.tableWrap}>
              <table className={styles.table}>
                <thead className={styles.thead}>
                  <tr>
                    <th scope="col">Пациент</th>
                    <th scope="col">Телефон</th>
                    <th scope="col">Дата рождения</th>
                    <th scope="col">Записи</th>
                    <th scope="col">Заметка</th>
                    <th scope="col">
                      <span className="visually-hidden">Действия</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {patients.map((patient) =>
                    editingId === patient.id ? (
                      <tr key={patient.id}>
                        <td className={styles.editCell} colSpan={6}>
                          <PatientForm
                            draft={draft}
                            original={patient}
                            onChange={setDraft}
                            onSave={handleSave}
                            onCancel={() => setEditingId(null)}
                            isSaving={isSaving}
                            error={formError}
                            idPrefix={patient.id}
                            submitLabel="Сохранить"
                          />
                        </td>
                      </tr>
                    ) : (
                      <tr key={patient.id}>
                        <td data-label="Пациент">
                          <div className={styles.identity}>
                            <span className={styles.name}>{patient.name}</span>
                            <StatusBadge tone={PATIENT_SOURCE_TONE[patient.source]}>
                              {PATIENT_SOURCE_LABEL[patient.source]}
                            </StatusBadge>
                          </div>
                          {/*
                            Те же факты, что в колонках справа, но одной строкой:
                            на телефоне пять пар «подпись → значение» давали
                            карточку в 240 px, из которых половина — подписи.
                            Колонки остаются для таблицы на мониторе.
                          */}
                          <span className={styles.facts}>{factsLine(patient)}</span>
                        </td>
                        <td data-label="Телефон">
                          <a className={styles.phone} href={patient.phoneHref}>
                            <Phone className={styles.phoneIcon} size={18} aria-hidden="true" />
                            {patient.phone}
                          </a>
                        </td>
                        <td data-label="Дата рождения">
                          {patient.birthDate ? (
                            formatBirthDate(patient.birthDate)
                          ) : (
                            <span className={styles.muted}>Не указана</span>
                          )}
                        </td>
                        <td data-label="Записи">
                          <div className={styles.visitsCell}>
                            <span className={styles.visits}>
                              {formatVisitsCount(patient.appointmentsCount)}
                            </span>
                            {patient.nextVisitAt ? (
                              <span className={styles.nextVisit}>
                                Ближайшая: {formatDayTime(patient.nextVisitAt)}
                              </span>
                            ) : patient.lastVisitAt ? (
                              <span className={styles.muted}>
                                Последняя: {formatDayTime(patient.lastVisitAt)}
                              </span>
                            ) : null}
                          </div>
                        </td>
                        <td data-label="Заметка">
                          {patient.notes ? (
                            <span className={styles.note}>{patient.notes}</span>
                          ) : (
                            <span className={styles.muted}>—</span>
                          )}
                        </td>
                        <td data-label="Действия">
                          {confirmId === patient.id ? (
                            <div className={styles.confirm}>
                              <span className={styles.confirmText}>
                                Удалить карточку? Записи и переписка останутся.
                              </span>
                              <Button
                                variant="danger"
                                onClick={() => handleDelete(patient)}
                                isBusy={deletingId === patient.id}
                              >
                                Удалить
                              </Button>
                              <Button variant="ghost" onClick={() => setConfirmId(null)}>
                                Отмена
                              </Button>
                            </div>
                          ) : (
                            <div className={styles.rowActions}>
                              {patient.conversationId ? (
                                <Link
                                  className={styles.conversationLink}
                                  href={`/dashboard/conversations?id=${patient.conversationId}`}
                                  aria-label={`Открыть диалог: ${patient.name}`}
                                  title="Открыть диалог"
                                >
                                  <MessagesSquare size={18} aria-hidden="true" />
                                </Link>
                              ) : null}
                              <IconButton
                                label={`Изменить карточку: ${patient.name}`}
                                icon={<Pencil size={18} aria-hidden="true" />}
                                onClick={() => startEdit(patient)}
                              />
                              {patient.derived ? null : (
                                <IconButton
                                  label={`Удалить карточку: ${patient.name}`}
                                  icon={<Trash2 size={18} aria-hidden="true" />}
                                  tone="danger"
                                  onClick={() => setConfirmId(patient.id)}
                                />
                              )}
                            </div>
                          )}
                        </td>
                      </tr>
                    )
                  )}
                </tbody>
              </table>
            </div>
          )}
        </Panel>
      ) : null}
    </>
  )
}

/** «14 марта 1988 · 38 лет · 3 записи · ближайшая Завтра, 11:00» */
function factsLine(patient: Patient): string {
  return [
    patient.birthDate ? formatBirthDate(patient.birthDate) : null,
    formatVisitsCount(patient.appointmentsCount),
    patient.nextVisitAt
      ? `ближайшая ${formatDayTime(patient.nextVisitAt).toLocaleLowerCase("ru-RU")}`
      : patient.lastVisitAt
        ? `последняя ${formatDayTime(patient.lastVisitAt).toLocaleLowerCase("ru-RU")}`
        : null,
  ]
    .filter(Boolean)
    .join(" · ")
}

function PatientForm({
  draft,
  original,
  onChange,
  onSave,
  onCancel,
  isSaving,
  error,
  idPrefix,
  submitLabel,
}: {
  draft: Draft
  /** Карточка до правки; у новой её нет. */
  original?: Patient
  onChange: (draft: Draft) => void
  onSave: () => void
  onCancel: () => void
  isSaving: boolean
  error: string | null
  idPrefix: string
  submitLabel: string
}) {
  const update = (patch: Partial<Draft>) => onChange({ ...draft, ...patch })
  // Номер связывает карточку с записями и перепиской, поэтому его смена —
  // не опечатка в поле, а перенос истории. Об этом нужно сказать до сохранения.
  const newDigits = phoneKey(draft.phone)
  const phoneChanged =
    Boolean(original) && newDigits.length >= 10 && newDigits !== phoneKey(original?.phone ?? "")
  // Предупреждение называет числа, а не последствия вообще: «переедут записи»
  // и «переедут 3 записи» — разные решения для того, кто правит опечатку.
  const phoneNotice = phoneChanged
    ? [
        original?.appointmentsCount
          ? `${formatVisitsCount(original.appointmentsCount)} перейдут на новый номер, напоминания придут на него.`
          : null,
        original?.conversationId
          ? `Переписка в WhatsApp останется у номера ${original.phone}: с него пишет пациент.`
          : null,
      ]
        .filter(Boolean)
        .join(" ")
    : ""

  return (
    <form
      className={styles.form}
      onSubmit={(event) => {
        event.preventDefault()
        onSave()
      }}
    >
      <div className={styles.formGrid}>
        <Field label="Имя и фамилия" htmlFor={`${idPrefix}-name`}>
          <TextInput
            id={`${idPrefix}-name`}
            value={draft.name}
            autoComplete="name"
            onChange={(event) => update({ name: event.target.value })}
          />
        </Field>

        <Field
          label="Телефон"
          htmlFor={`${idPrefix}-phone`}
          hint="С кодом страны: +7 700 123 45 67"
        >
          <TextInput
            id={`${idPrefix}-phone`}
            type="tel"
            inputMode="tel"
            value={draft.phone}
            autoComplete="tel"
            aria-describedby={`${idPrefix}-phone-hint`}
            onChange={(event) => update({ phone: event.target.value })}
          />
        </Field>

        <Field
          label="Дата рождения"
          htmlFor={`${idPrefix}-birth-date`}
          hint="Необязательно"
        >
          <TextInput
            id={`${idPrefix}-birth-date`}
            type="date"
            min={EARLIEST_BIRTH_DATE}
            max={localDateKey()}
            value={draft.birthDate}
            aria-describedby={`${idPrefix}-birth-date-hint`}
            onChange={(event) => update({ birthDate: event.target.value })}
          />
        </Field>
      </div>

      <Field
        label="Заметка администратора"
        htmlFor={`${idPrefix}-notes`}
        hint="Видна только вам: когда удобно звонить, кто направил, что учесть при записи. Пациенту не отправляется."
      >
        <TextArea
          id={`${idPrefix}-notes`}
          className={styles.notesInput}
          value={draft.notes}
          aria-describedby={`${idPrefix}-notes-hint`}
          onChange={(event) => update({ notes: event.target.value })}
        />
      </Field>

      {phoneNotice ? (
        <p className={styles.phoneNotice} role="status">
          {phoneNotice}
        </p>
      ) : null}
      {error ? <FormMessage tone="danger">{error}</FormMessage> : null}

      <div className={styles.formActions}>
        <Button variant="primary" type="submit" isBusy={isSaving}>
          {isSaving ? "Сохраняем…" : submitLabel}
        </Button>
        <Button variant="ghost" onClick={onCancel} disabled={isSaving}>
          Отменить
        </Button>
      </div>
    </form>
  )
}
