"use client"

import { useEffect, useState } from "react"
import type {
  AgentMode,
  AgentSettings,
  AgentSettingsInput,
  AgentTone,
  Language,
  ReminderSettings,
} from "@/lib/types"
import { PageHeader } from "../layout/PageHeader"
import { Panel } from "../ui/Panel"
import { Button } from "../ui/Button"
import { Field, RadioOption, Select, Switch, TextArea } from "../ui/Field"
import { ErrorBlock, FormMessage, LoadingRows } from "../ui/States"
import { useAsyncData } from "../hooks/useAsyncData"
import { apiSend } from "../api"
import { AGENT_TONE_LABEL, LANGUAGE_LABEL } from "../labels"
import styles from "./AgentSettingsScreen.module.css"

const TEXT_LIMIT = 1000

function toInput(settings: AgentSettings): AgentSettingsInput {
  return {
    mode: settings.mode,
    tone: settings.tone,
    language: settings.language,
    greetingText: settings.greetingText,
    emergencyText: settings.emergencyText,
  }
}

export function AgentSettingsScreen() {
  const { data, error, isLoading, reload } = useAsyncData<AgentSettings>(
    "/api/dashboard/agent-settings"
  )

  const reminders = useAsyncData<ReminderSettings>(
    "/api/dashboard/reminder-settings"
  )

  const [draft, setDraft] = useState<AgentSettingsInput | null>(null)
  const [reminderDraft, setReminderDraft] = useState<ReminderSettings | null>(null)
  const [isSaving, setIsSaving] = useState(false)
  const [saveError, setSaveError] = useState<string | null>(null)
  const [isSaved, setIsSaved] = useState(false)

  useEffect(() => {
    if (data) setDraft(toInput(data))
  }, [data])

  useEffect(() => {
    if (reminders.data) setReminderDraft(reminders.data)
  }, [reminders.data])

  const settingsDirty =
    data !== null &&
    draft !== null &&
    JSON.stringify(draft) !== JSON.stringify(toInput(data))

  const remindersDirty =
    reminders.data !== null &&
    reminderDraft !== null &&
    JSON.stringify(reminderDraft) !== JSON.stringify(reminders.data)

  const isDirty = settingsDirty || remindersDirty

  function update(patch: Partial<AgentSettingsInput>) {
    setIsSaved(false)
    setDraft((previous) => (previous ? { ...previous, ...patch } : previous))
  }

  function updateReminders(patch: Partial<ReminderSettings>) {
    setIsSaved(false)
    setReminderDraft((previous) => (previous ? { ...previous, ...patch } : previous))
  }

  async function handleSave() {
    if (!draft) return

    if (!draft.greetingText.trim() || !draft.emergencyText.trim()) {
      setSaveError("Приветствие и экстренный текст не могут быть пустыми.")
      return
    }

    setIsSaving(true)
    setSaveError(null)
    setIsSaved(false)
    try {
      if (settingsDirty) {
        await apiSend<AgentSettings>(
          "/api/dashboard/agent-settings",
          "PUT",
          draft
        )
        reload()
      }
      if (remindersDirty && reminderDraft) {
        await apiSend<ReminderSettings>(
          "/api/dashboard/reminder-settings",
          "PUT",
          reminderDraft
        )
        reminders.reload()
      }
      setIsSaved(true)
    } catch (cause) {
      setSaveError(
        cause instanceof Error ? cause.message : "Не удалось сохранить настройки."
      )
    } finally {
      setIsSaving(false)
    }
  }

  return (
    <>
      <PageHeader
        title="Настройки агента"
        description="Как агент общается с пациентами и что делает в спорных случаях."
        action={
          <div className={styles.headerActions}>
            {isDirty ? (
              <Button
                variant="ghost"
                onClick={() => {
                  setDraft(data ? toInput(data) : null)
                  setReminderDraft(reminders.data)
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
              {isSaving ? "Сохраняем…" : "Сохранить настройки"}
            </Button>
          </div>
        }
      />

      {error ? <ErrorBlock message={error} onRetry={reload} /> : null}
      {isLoading && !draft ? (
        <LoadingRows rows={3} label="Загружаем настройки…" />
      ) : null}

      {draft ? (
        <div className={isDirty ? `${styles.page} ${styles.pageWithSaveBar}` : styles.page}>
          <div className={styles.status} aria-live="polite">
            {saveError ? <FormMessage tone="danger">{saveError}</FormMessage> : null}
            {isSaved && !isDirty ? (
              <FormMessage tone="success">Настройки сохранены.</FormMessage>
            ) : null}
            {isDirty && !saveError ? (
              <p className={styles.dirtyHint}>
                Есть несохраненные изменения. Агент применит их после сохранения.
              </p>
            ) : null}
          </div>

          <Panel
            title="Режим работы"
            description="Определяет, отправляет ли агент ответы сам."
          >
            <fieldset className={styles.modeGroup}>
              <legend className="visually-hidden">Режим ответов агента</legend>
              <RadioOption
                name="agent-mode"
                value="draft"
                checked={draft.mode === "draft"}
                onChange={(value) => update({ mode: value as AgentMode })}
                label="Черновики"
                description="Агент готовит ответ, отправляете вы. Подходит для первых дней работы."
              />
              <RadioOption
                name="agent-mode"
                value="auto"
                checked={draft.mode === "auto"}
                onChange={(value) => update({ mode: value as AgentMode })}
                label="Автоответы"
                description="Агент сам отвечает про услуги, цены, адрес и свободное время."
              />
              <RadioOption
                name="agent-mode"
                value="paused"
                checked={draft.mode === "paused"}
                onChange={(value) => update({ mode: value as AgentMode })}
                label="Пауза"
                description="Агент сохраняет обращения, но не отправляет ответы."
              />
            </fieldset>
            <p className={styles.note}>
              Во всех режимах агент передаёт администратору просьбы позвать человека и
              сообщения о срочном состоянии: кровотечение, отёк лица, высокая
              температура, «не могу терпеть». Обычную жалобу на зубную боль агент
              ведёт сам — предлагает осмотр и ближайшее время.
            </p>
          </Panel>

          <Panel title="Язык и тон" description="Как звучат ответы агента.">
            <div className={styles.row}>
              <Field label="Язык ответов" htmlFor="agent-language">
                <Select
                  id="agent-language"
                  value={draft.language}
                  onChange={(event) =>
                    update({ language: event.target.value as Language })
                  }
                >
                  {(Object.keys(LANGUAGE_LABEL) as Language[]).map((value) => (
                    <option key={value} value={value}>
                      {LANGUAGE_LABEL[value]}
                    </option>
                  ))}
                </Select>
              </Field>

              <Field label="Тон общения" htmlFor="agent-tone">
                <Select
                  id="agent-tone"
                  value={draft.tone}
                  onChange={(event) =>
                    update({ tone: event.target.value as AgentTone })
                  }
                >
                  {(Object.keys(AGENT_TONE_LABEL) as AgentTone[]).map((value) => (
                    <option key={value} value={value}>
                      {AGENT_TONE_LABEL[value]}
                    </option>
                  ))}
                </Select>
              </Field>
            </div>
            {draft.language === "en" ? (
              <p className={styles.note}>
                Названия услуг и цены агент берёт из каталога как есть. Приветствие и
                текст для срочных случаев напишите по-английски — русский текст в
                английских ответах заменяется стандартным.
              </p>
            ) : null}
          </Panel>

          <Panel
            title="Напоминания о записи"
            description="Агент напомнит пациенту о приеме в WhatsApp."
          >
            {reminders.error ? (
              <ErrorBlock message={reminders.error} onRetry={reminders.reload} />
            ) : null}
            {reminders.isLoading && !reminderDraft ? (
              <LoadingRows rows={2} label="Загружаем напоминания…" />
            ) : null}

            {reminderDraft ? (
              <>
                <Switch
                  id="reminders-enabled"
                  checked={reminderDraft.enabled}
                  label="Отправлять напоминания"
                  description={
                    reminderDraft.enabled
                      ? "Пациент получит одно сообщение перед приемом."
                      : "Напоминания выключены — агент ничего не отправит."
                  }
                  onChange={(checked) => updateReminders({ enabled: checked })}
                />

                <fieldset className={styles.reminderGroup}>
                  <legend className={styles.groupLegend}>
                    За сколько предупредить
                  </legend>
                  <RadioOption
                    name="reminder-lead"
                    value="1"
                    checked={reminderDraft.leadHours === 1}
                    disabled={!reminderDraft.enabled}
                    onChange={() => updateReminders({ leadHours: 1 })}
                    label="За 1 час"
                    description="Подходит, когда пациенты живут рядом с клиникой."
                  />
                  <RadioOption
                    name="reminder-lead"
                    value="2"
                    checked={reminderDraft.leadHours === 2}
                    disabled={!reminderDraft.enabled}
                    onChange={() => updateReminders({ leadHours: 2 })}
                    label="За 2 часа"
                    description="Больше времени, чтобы перенести или отменить прием."
                  />
                </fieldset>
              </>
            ) : null}
          </Panel>

          <Panel
            title="Готовые тексты"
            description="Эти сообщения агент отправляет дословно."
          >
            <div className={styles.texts}>
              <Field
                label="Приветствие"
                htmlFor="agent-greeting"
                hint="Первое сообщение в новом диалоге. Сообщите, что отвечает автоматический помощник и как позвать человека."
              >
                <TextArea
                  id="agent-greeting"
                  value={draft.greetingText}
                  maxLength={TEXT_LIMIT}
                  aria-describedby="agent-greeting-hint"
                  onChange={(event) => update({ greetingText: event.target.value })}
                />
              </Field>
              <p className={styles.counter}>
                {draft.greetingText.length} из {TEXT_LIMIT} символов
              </p>

              <Field
                label="Экстренный текст"
                htmlFor="agent-emergency"
                hint="Отправляется при словах о сильной боли, отеке или температуре. Диалог сразу уходит администратору."
              >
                <TextArea
                  id="agent-emergency"
                  value={draft.emergencyText}
                  maxLength={TEXT_LIMIT}
                  aria-describedby="agent-emergency-hint"
                  onChange={(event) => update({ emergencyText: event.target.value })}
                />
              </Field>
              <p className={styles.counter}>
                {draft.emergencyText.length} из {TEXT_LIMIT} символов
              </p>
            </div>
          </Panel>
        </div>
      ) : null}

      {/*
        На телефоне кнопка «Сохранить» в шапке уезжает за экран, пока владелец
        правит тексты внизу длинной формы. Полоса над нижним меню появляется
        только при несохранённых изменениях.
      */}
      {draft && isDirty ? (
        <div className={styles.mobileSaveBar}>
          <span className={styles.dirtyHint}>Есть несохранённые изменения</span>
          <Button variant="primary" onClick={handleSave} isBusy={isSaving}>
            {isSaving ? "Сохраняем…" : "Сохранить"}
          </Button>
        </div>
      ) : null}
    </>
  )
}
