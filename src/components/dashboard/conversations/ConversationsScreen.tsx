"use client"

import { useState, type ReactNode } from "react"
import { useRouter, useSearchParams } from "next/navigation"
import {
  ArrowLeft,
  Ban,
  Bot,
  ChevronRight,
  CircleCheck,
  CircleUser,
  Clock,
  Hand,
  Inbox,
  MessagesSquare,
  Search,
  TriangleAlert,
} from "lucide-react"
import type {
  ConversationDetail,
  ConversationStatus,
  ConversationSummary,
  Message,
} from "@/lib/types"
import { PageHeader } from "../layout/PageHeader"
import { Button } from "../ui/Button"
import { TextInput } from "../ui/Field"
import { StatusBadge } from "../ui/StatusBadge"
import { EmptyBlock, ErrorBlock, FormMessage, LoadingRows } from "../ui/States"
import { useAsyncData, useDebouncedValue } from "../hooks/useAsyncData"
import { apiSend } from "../api"
import {
  CONVERSATION_FILTERS,
  CONVERSATION_STATUS_LABEL,
  CONVERSATION_STATUS_TONE,
  HANDOFF_REASON_LABEL,
  MESSAGE_SENDER_LABEL,
} from "../labels"
import { formatRelativeTime, formatTime, formatWaiting } from "../format"
import styles from "./ConversationsScreen.module.css"

const STATUS_ICON: Record<ConversationStatus, ReactNode> = {
  new: <Inbox size={14} aria-hidden="true" />,
  agent_active: <Bot size={14} aria-hidden="true" />,
  needs_human: <Hand size={14} aria-hidden="true" />,
  human_active: <CircleUser size={14} aria-hidden="true" />,
  resolved: <CircleCheck size={14} aria-hidden="true" />,
  lost: <Ban size={14} aria-hidden="true" />,
}

export function ConversationsScreen() {
  const router = useRouter()
  const searchParams = useSearchParams()

  const statusParam = searchParams.get("status") ?? "all"
  const status = CONVERSATION_FILTERS.some((item) => item.value === statusParam)
    ? (statusParam as ConversationStatus | "all")
    : "all"
  const selectedId = searchParams.get("id")

  const [query, setQuery] = useState("")
  const debouncedQuery = useDebouncedValue(query)

  const list = useAsyncData<ConversationSummary[]>(
    `/api/dashboard/conversations?status=${encodeURIComponent(
      status
    )}&q=${encodeURIComponent(debouncedQuery)}`
  )
  const detail = useAsyncData<ConversationDetail>(
    selectedId ? `/api/dashboard/conversations/${selectedId}` : null
  )

  const [isActing, setIsActing] = useState(false)
  const [actionError, setActionError] = useState<string | null>(null)

  function navigate(next: { status?: string; id?: string | null }) {
    const params = new URLSearchParams()
    const nextStatus = next.status ?? status
    if (nextStatus !== "all") params.set("status", nextStatus)

    const nextId = next.id === undefined ? selectedId : next.id
    if (nextId) params.set("id", nextId)

    const search = params.toString()
    router.push(`/dashboard/conversations${search ? `?${search}` : ""}`, {
      scroll: false,
    })
  }

  async function runAction(kind: "take" | "release") {
    if (!selectedId) return

    setIsActing(true)
    setActionError(null)
    try {
      const updated = await apiSend<ConversationDetail>(
        `/api/dashboard/conversations/${selectedId}/${kind}`,
        "POST"
      )
      detail.replace(updated)
      list.reload()
    } catch (cause) {
      setActionError(
        cause instanceof Error ? cause.message : "Не удалось изменить диалог."
      )
    } finally {
      setIsActing(false)
    }
  }

  return (
    <>
      <PageHeader
        title="Диалоги"
        description="История переписки, причина передачи и переключение между агентом и администратором."
      />

      <div className={styles.filters}>
        <div className={styles.chips} role="group" aria-label="Фильтр по статусу">
          {CONVERSATION_FILTERS.map((item) => (
            <button
              key={item.value}
              type="button"
              className={item.value === status ? styles.chipActive : styles.chip}
              aria-pressed={item.value === status}
              onClick={() => navigate({ status: item.value, id: null })}
            >
              {item.label}
            </button>
          ))}
        </div>

        <div className={styles.search}>
          <label className="visually-hidden" htmlFor="conversation-search">
            Поиск по имени или телефону
          </label>
          <Search className={styles.searchIcon} size={18} aria-hidden="true" />
          <TextInput
            id="conversation-search"
            type="search"
            className={styles.searchInput}
            placeholder="Имя или телефон"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
        </div>
      </div>

      <div className={styles.layout}>
        <section
          className={[styles.listColumn, selectedId ? styles.hiddenOnMobile : ""]
            .filter(Boolean)
            .join(" ")}
          aria-label="Список диалогов"
        >
          {list.error ? (
            <div className={styles.listPadding}>
              <ErrorBlock message={list.error} onRetry={list.reload} />
            </div>
          ) : null}

          {list.isLoading && !list.data ? (
            <div className={styles.listPadding}>
              <LoadingRows rows={4} label="Загружаем диалоги…" />
            </div>
          ) : null}

          {list.data && list.data.length === 0 ? (
            <EmptyBlock
              icon={<MessagesSquare size={22} aria-hidden="true" />}
              title="Диалогов не найдено"
              description="Измените фильтр или очистите поиск."
            />
          ) : null}

          {list.data && list.data.length > 0 ? (
            <ul>
              {list.data.map((item) => (
                <li key={item.id}>
                  <button
                    type="button"
                    className={
                      item.id === selectedId ? styles.listItemActive : styles.listItem
                    }
                    aria-current={item.id === selectedId ? "true" : undefined}
                    onClick={() => navigate({ id: item.id })}
                  >
                    <span className={styles.listItemMain}>
                      <span className={styles.listItemTop}>
                        <span className={styles.listItemName}>
                          {item.patientName}
                        </span>
                        <span className={styles.listItemTime}>
                          {formatRelativeTime(item.lastMessageAt)}
                        </span>
                      </span>
                      <span className={styles.listItemPreview}>
                        {item.lastMessagePreview}
                      </span>
                      <span className={styles.listItemBadges}>
                        <StatusBadge
                          tone={CONVERSATION_STATUS_TONE[item.status]}
                          icon={STATUS_ICON[item.status]}
                        >
                          {CONVERSATION_STATUS_LABEL[item.status]}
                        </StatusBadge>
                        {item.waitingMinutes !== null ? (
                          <span className={styles.waiting}>
                            <Clock size={13} aria-hidden="true" />
                            {formatWaiting(item.waitingMinutes)}
                          </span>
                        ) : null}
                      </span>
                    </span>
                    <ChevronRight
                      className={styles.listChevron}
                      size={18}
                      aria-hidden="true"
                    />
                  </button>
                </li>
              ))}
            </ul>
          ) : null}
        </section>

        <section
          className={[styles.detailColumn, selectedId ? "" : styles.hiddenOnMobile]
            .filter(Boolean)
            .join(" ")}
          aria-label="Переписка"
        >
          {!selectedId ? (
            <EmptyBlock
              icon={<MessagesSquare size={22} aria-hidden="true" />}
              title="Выберите диалог"
              description="Слева — все обращения. Откройте любое, чтобы увидеть переписку и причину передачи."
            />
          ) : null}

          {selectedId && detail.error ? (
            <div className={styles.detailPadding}>
              <ErrorBlock message={detail.error} onRetry={detail.reload} />
            </div>
          ) : null}

          {selectedId && detail.isLoading && !detail.data ? (
            <div className={styles.detailPadding}>
              <LoadingRows rows={3} label="Загружаем переписку…" />
            </div>
          ) : null}

          {detail.data ? (
            <ConversationThread
              conversation={detail.data}
              isActing={isActing}
              actionError={actionError}
              onBack={() => navigate({ id: null })}
              onTake={() => runAction("take")}
              onRelease={() => runAction("release")}
            />
          ) : null}
        </section>
      </div>
    </>
  )
}

function ConversationThread({
  conversation,
  isActing,
  actionError,
  onBack,
  onTake,
  onRelease,
}: {
  conversation: ConversationDetail
  isActing: boolean
  actionError: string | null
  onBack: () => void
  onTake: () => void
  onRelease: () => void
}) {
  const isHumanActive = conversation.status === "human_active"

  return (
    <div className={styles.thread}>
      <header className={styles.threadHeader}>
        <Button
          className={styles.backButton}
          icon={<ArrowLeft size={18} aria-hidden="true" />}
          onClick={onBack}
        >
          К списку
        </Button>

        <div className={styles.threadTitleBlock}>
          <h2 className={styles.threadTitle}>{conversation.patientName}</h2>
          <a className={styles.threadPhone} href={`tel:${conversation.patientPhone.replace(/\s/g, "")}`}>
            {conversation.patientPhone}
          </a>
        </div>

        <StatusBadge
          tone={CONVERSATION_STATUS_TONE[conversation.status]}
          icon={STATUS_ICON[conversation.status]}
        >
          {CONVERSATION_STATUS_LABEL[conversation.status]}
        </StatusBadge>
      </header>

      {conversation.handoffReason ? (
        <div className={styles.handoff}>
          <TriangleAlert className={styles.handoffIcon} size={18} aria-hidden="true" />
          <div>
            <p className={styles.handoffTitle}>
              {HANDOFF_REASON_LABEL[conversation.handoffReason]}
            </p>
            {conversation.waitingMinutes !== null ? (
              <p className={styles.handoffMeta}>
                Пациент ждет ответа {formatWaiting(conversation.waitingMinutes)}.
              </p>
            ) : null}
          </div>
        </div>
      ) : null}

      <ol className={styles.messages}>
        {conversation.messages.map((message) => (
          <MessageRow key={message.id} message={message} />
        ))}
      </ol>

      <footer className={styles.threadFooter}>
        {actionError ? <FormMessage tone="danger">{actionError}</FormMessage> : null}
        <div className={styles.threadActions}>
          {isHumanActive ? (
            <Button variant="primary" onClick={onRelease} isBusy={isActing}>
              {isActing ? "Возвращаем…" : "Вернуть агенту"}
            </Button>
          ) : (
            <Button variant="primary" onClick={onTake} isBusy={isActing}>
              {isActing ? "Берем…" : "Взять диалог"}
            </Button>
          )}
          <p className={styles.actionHint}>
            {isHumanActive
              ? "Агент снова начнет отвечать автоматически."
              : "Автоответы остановятся, вы отвечаете в WhatsApp сами."}
          </p>
        </div>
      </footer>
    </div>
  )
}

function MessageRow({ message }: { message: Message }) {
  if (message.sender === "system") {
    return (
      <li className={styles.systemMessage}>
        <span>{message.text}</span>
        <time dateTime={message.sentAt}>{formatTime(message.sentAt)}</time>
      </li>
    )
  }

  const isIncoming = message.sender === "patient"

  return (
    <li className={isIncoming ? styles.incoming : styles.outgoing}>
      <div className={isIncoming ? styles.bubbleIncoming : styles.bubbleOutgoing}>
        <span className={styles.messageSender}>
          {MESSAGE_SENDER_LABEL[message.sender]}
        </span>
        <p className={styles.messageText}>{message.text}</p>
        <time className={styles.messageTime} dateTime={message.sentAt}>
          {formatTime(message.sentAt)}
        </time>
      </div>
    </li>
  )
}
