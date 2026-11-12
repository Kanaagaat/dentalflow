"use client"

import { useEffect, useRef, useState, type ReactNode } from "react"
import { useRouter, useSearchParams } from "next/navigation"
import {
  ArrowLeft,
  Ban,
  Bot,
  Check,
  ChevronRight,
  CircleCheck,
  CircleUser,
  Clock,
  Download,
  FileText,
  Hand,
  Inbox,
  MessagesSquare,
  Search,
  Send,
  TriangleAlert,
} from "lucide-react"
import type {
  ConversationDetail,
  ConversationReplyResult,
  ConversationStatus,
  ConversationSummary,
  Message,
  MessageDeliveryStatus,
  Overview,
} from "@/lib/types"
import { PageHeader } from "../layout/PageHeader"
import { Button } from "../ui/Button"
import { TextArea, TextInput } from "../ui/Field"
import { StatusBadge } from "../ui/StatusBadge"
import { EmptyBlock, ErrorBlock, FormMessage, LoadingRows } from "../ui/States"
import { useAsyncData, useDebouncedValue } from "../hooks/useAsyncData"
import { apiSend } from "../api"
import {
  CONVERSATION_FILTERS,
  CONVERSATION_STATUS_LABEL,
  CONVERSATION_STATUS_TONE,
  HANDOFF_REASON_LABEL,
  MESSAGE_DELIVERY_LABEL,
  MESSAGE_DELIVERY_TONE,
  MESSAGE_SENDER_LABEL,
} from "../labels"
import { formatRelativeTime, formatTime, formatWaiting } from "../format"
import { useFullScreenChrome } from "../layout/useFullScreenChrome"
import styles from "./ConversationsScreen.module.css"

const LIST_REFRESH_MS = 15_000
const THREAD_REFRESH_MS = 5_000

const DELIVERY_ICON: Record<MessageDeliveryStatus, ReactNode> = {
  sent: <Check size={13} aria-hidden="true" />,
  delivered: <Check size={13} aria-hidden="true" />,
  read: <Check size={13} aria-hidden="true" />,
  failed: <TriangleAlert size={13} aria-hidden="true" />,
  draft: <FileText size={13} aria-hidden="true" />,
}

const STATUS_ICON: Record<ConversationStatus, ReactNode> = {
  new: <Inbox size={14} aria-hidden="true" />,
  agent_active: <Bot size={14} aria-hidden="true" />,
  needs_human: <Hand size={14} aria-hidden="true" />,
  human_active: <CircleUser size={14} aria-hidden="true" />,
  resolved: <CircleCheck size={14} aria-hidden="true" />,
  lost: <Ban size={14} aria-hidden="true" />,
}

export function ConversationsScreen({
  manualReplyEnabled = false,
}: {
  manualReplyEnabled?: boolean
}) {
  const router = useRouter()
  const searchParams = useSearchParams()

  // Счётчики берём из сводки: список приходит уже отфильтрованным по статусу и
  // сам сказать, сколько диалогов в остальных, не может.
  const overview = useAsyncData<Overview>("/api/dashboard/overview", LIST_REFRESH_MS)
  const counts: Partial<Record<ConversationStatus | "all", number>> = {
    needs_human: overview.data?.handoffQueueCount,
    new: overview.data?.newConversationsCount,
    lost: overview.data?.lostConversationsCount,
  }

  const statusParam = searchParams.get("status")
  /**
   * Без явного фильтра экран открывается на очереди «ждут человека», когда она
   * не пуста: ради неё сюда и заходят, а в общем списке эти диалоги теряются
   * между завершёнными. Как только администратор выбрал фильтр сам, выбор
   * живёт в адресе и подстановка больше не срабатывает.
   */
  const status: ConversationStatus | "all" =
    statusParam && CONVERSATION_FILTERS.some((item) => item.value === statusParam)
      ? (statusParam as ConversationStatus | "all")
      : (overview.data?.handoffQueueCount ?? 0) > 0
        ? "needs_human"
        : "all"
  const selectedId = searchParams.get("id")

  const [query, setQuery] = useState("")
  const debouncedQuery = useDebouncedValue(query)

  // Сообщения приходят из WhatsApp когда угодно. Открытый диалог обновляется
  // чаще списка: администратор смотрит именно в него и ждёт ответа пациента.
  const list = useAsyncData<ConversationSummary[]>(
    `/api/dashboard/conversations?status=${encodeURIComponent(
      status
    )}&q=${encodeURIComponent(debouncedQuery)}`,
    LIST_REFRESH_MS
  )
  const detail = useAsyncData<ConversationDetail>(
    selectedId ? `/api/dashboard/conversations/${selectedId}` : null,
    THREAD_REFRESH_MS
  )

  const [isActing, setIsActing] = useState(false)
  const [actionError, setActionError] = useState<string | null>(null)

  function navigate(next: { status?: string; id?: string | null }) {
    const params = new URLSearchParams()
    const nextStatus = next.status ?? status
    // «Все» тоже пишется в адрес: иначе подстановка очереди вернула бы фильтр
    // «ждут человека» сразу после того, как его сняли.
    params.set("status", nextStatus)

    const nextId = next.id === undefined ? selectedId : next.id
    if (nextId) params.set("id", nextId)

    const search = params.toString()
    router.push(`/dashboard/conversations${search ? `?${search}` : ""}`, {
      scroll: false,
    })
  }

  const [replyText, setReplyText] = useState("")
  const [isSending, setIsSending] = useState(false)
  const [replyError, setReplyError] = useState<string | null>(null)
  const [replyNotice, setReplyNotice] = useState<string | null>(null)

  useEffect(() => {
    setReplyText("")
    setReplyError(null)
    setReplyNotice(null)
  }, [selectedId])

  /**
   * Отправка пациенту: либо свой текст, либо черновик, который агент уже
   * сохранил в диалоге. Результат доставки приходит вместе с диалогом, поэтому
   * «не доставлено» видно и в переписке, и здесь.
   */
  async function sendReply(payload: { text: string } | { messageId: string }) {
    if (!selectedId) return

    setIsSending(true)
    setReplyError(null)
    setReplyNotice(null)
    try {
      const result = await apiSend<ConversationReplyResult>(
        `/api/dashboard/conversations/${selectedId}/reply`,
        "POST",
        payload
      )
      detail.replace(result.conversation)
      list.reload()
      if ("text" in payload) setReplyText("")
      if (result.delivery.status === "sent") {
        setReplyNotice("Сообщение отправлено пациенту в WhatsApp.")
      } else {
        setReplyError(result.delivery.error ?? "Сообщение не доставлено.")
      }
    } catch (cause) {
      setReplyError(
        cause instanceof Error ? cause.message : "Не удалось отправить сообщение."
      )
    } finally {
      setIsSending(false)
    }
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
        action={
          // Выгрузка переписок жила только в удалённом прототипе /pilot.
          // Обычная ссылка, а не fetch: файл должен скачаться браузером.
          <a className={styles.exportLink} href="/api/export?format=csv" download>
            <Download size={16} aria-hidden="true" />
            Выгрузить CSV
          </a>
        }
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
              {counts[item.value] ? (
                <span className={styles.chipCount}>{counts[item.value]}</span>
              ) : null}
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
              replyText={replyText}
              isSending={isSending}
              replyError={replyError}
              replyNotice={replyNotice}
              onReplyTextChange={setReplyText}
              onSendReply={() => sendReply({ text: replyText })}
              onSendDraft={(messageId) => sendReply({ messageId })}
              manualReplyEnabled={manualReplyEnabled}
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
  replyText,
  isSending,
  replyError,
  replyNotice,
  onReplyTextChange,
  onSendReply,
  onSendDraft,
  manualReplyEnabled,
  onBack,
  onTake,
  onRelease,
}: {
  conversation: ConversationDetail
  isActing: boolean
  actionError: string | null
  replyText: string
  isSending: boolean
  replyError: string | null
  replyNotice: string | null
  onReplyTextChange: (value: string) => void
  onSendReply: () => void
  onSendDraft: (messageId: string) => void
  manualReplyEnabled: boolean
  onBack: () => void
  onTake: () => void
  onRelease: () => void
}) {
  const isHumanActive = conversation.status === "human_active"
  const needsHuman = !isHumanActive && Boolean(conversation.handoffReason)
  const messagesRef = useRef<HTMLOListElement>(null)

  // Открытая переписка занимает телефон целиком: под полем ответа таб-бар
  // перекрывал бы кнопку отправки, а вернуться к списку можно кнопкой в шапке.
  useFullScreenChrome(true)
  const isAtBottomRef = useRef(true)

  // Лента переписки прокручивается внутри себя. Без этого свежий ответ и его
  // статус доставки оказываются ниже видимой области.
  //
  // Переписка обновляется сама, поэтому вниз прокручиваем только когда там уже
  // и находимся: иначе входящее сообщение выдёргивало бы из истории, которую
  // администратор в этот момент читает.
  useEffect(() => {
    const list = messagesRef.current
    if (list && isAtBottomRef.current) list.scrollTop = list.scrollHeight
  }, [conversation.id, conversation.messages.length])

  // Новый диалог всегда открывается на последнем сообщении.
  useEffect(() => {
    isAtBottomRef.current = true
  }, [conversation.id])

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

        {/*
          На телефоне статус стоит строкой ниже — вместе с кнопкой, которая его
          меняет. Бейдж здесь остаётся для широкого экрана, где полоса состояния
          и шапка видны одновременно и не спорят за место.
        */}
        <span className={styles.hiddenOnMobile}>
          <StatusBadge
            tone={CONVERSATION_STATUS_TONE[conversation.status]}
            icon={STATUS_ICON[conversation.status]}
          >
            {CONVERSATION_STATUS_LABEL[conversation.status]}
          </StatusBadge>
        </span>
      </header>

      {/*
        Причина передачи и кнопка «Взять» — одна строка, а не две.
        Отдельная строка действий под перепиской стоила 61 px и разводила
        причину и ответ на неё по разным концам экрана; здесь администратор
        читает «ждёт 42 минуты» и тут же берёт диалог.
      */}
      <div className={needsHuman ? styles.handoffUrgent : styles.handoff}>
        {needsHuman ? (
          <TriangleAlert className={styles.handoffIcon} size={18} aria-hidden="true" />
        ) : null}
        <p className={styles.handoffTitle}>
          {isHumanActive ? (
            <>
              <strong>Ведёте вы.</strong> Агент не отвечает.
            </>
          ) : conversation.handoffReason ? (
            <>
              <strong>Нужен человек:</strong>{" "}
              {HANDOFF_REASON_LABEL[conversation.handoffReason].toLowerCase()}
              {conversation.waitingMinutes !== null
                ? ` · ждёт ${formatWaiting(conversation.waitingMinutes)}`
                : ""}
            </>
          ) : (
            <>Отвечает агент — можно вмешаться в любой момент.</>
          )}
        </p>
        {isHumanActive ? (
          <Button
            className={styles.handoffAction}
            onClick={onRelease}
            isBusy={isActing}
            title="Агент снова начнёт отвечать автоматически. В режиме автоответов пациент получит сообщение: если вопросов больше нет, диалог переходит ассистенту."
          >
            {isActing ? "Возвращаем…" : "Вернуть агенту"}
          </Button>
        ) : (
          <Button
            className={styles.handoffAction}
            onClick={onTake}
            isBusy={isActing}
            aria-label="Взять диалог"
            title="Автоответы остановятся, вы отвечаете в WhatsApp сами. В режиме автоответов пациент получит сообщение, что подключился администратор."
          >
            {isActing ? "Берем…" : "Взять"}
          </Button>
        )}
      </div>

      <ol
        className={styles.messages}
        ref={messagesRef}
        onScroll={(event) => {
          const { scrollTop, scrollHeight, clientHeight } = event.currentTarget
          isAtBottomRef.current = scrollHeight - scrollTop - clientHeight < 48
        }}
      >
        {conversation.messages.map((message) => (
          <MessageRow
            key={message.id}
            message={message}
            isSending={isSending}
            onSendDraft={onSendDraft}
            manualReplyEnabled={manualReplyEnabled}
          />
        ))}
      </ol>

      <footer className={styles.threadFooter}>
        {actionError ? <FormMessage tone="danger">{actionError}</FormMessage> : null}
        {replyError ? <FormMessage tone="danger">{replyError}</FormMessage> : null}
        {replyNotice ? <FormMessage tone="success">{replyNotice}</FormMessage> : null}

        {manualReplyEnabled ? <div className={styles.composer}>
          <label className={styles.composerLabel} htmlFor="conversation-reply">
            Ответ пациенту
          </label>
          <TextArea
            id="conversation-reply"
            rows={3}
            placeholder="Напишите ответ — он уйдет пациенту в WhatsApp"
            value={replyText}
            onChange={(event) => onReplyTextChange(event.target.value)}
            disabled={isSending}
          />
          <div className={styles.composerActions}>
            <Button
              variant="primary"
              icon={<Send size={18} aria-hidden="true" />}
              onClick={onSendReply}
              isBusy={isSending}
              disabled={replyText.trim().length === 0}
            >
              {isSending ? "Отправляем…" : "Отправить"}
            </Button>
            <p className={styles.composerHint}>
              {isHumanActive
                ? "Сообщение уйдет пациенту от вашего имени."
                : "После отправки диалог перейдет к вам, агент отвечать перестанет."}
            </p>
          </div>
        </div> : null}
      </footer>
    </div>
  )
}

function MessageRow({
  message,
  isSending,
  onSendDraft,
  manualReplyEnabled,
}: {
  message: Message
  isSending: boolean
  onSendDraft: (messageId: string) => void
  manualReplyEnabled: boolean
}) {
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
        {message.delivery ? (
          <div className={styles.delivery}>
            <StatusBadge
              tone={MESSAGE_DELIVERY_TONE[message.delivery.status]}
              icon={DELIVERY_ICON[message.delivery.status]}
            >
              {MESSAGE_DELIVERY_LABEL[message.delivery.status]}
            </StatusBadge>
            {manualReplyEnabled &&
            (message.delivery.status === "draft" || message.delivery.status === "failed") ? (
              <Button
                icon={<Send size={16} aria-hidden="true" />}
                aria-label="Отправить это сообщение пациенту"
                onClick={() => onSendDraft(message.id)}
                isBusy={isSending}
              >
                Отправить
              </Button>
            ) : null}
            {message.delivery.error ? (
              <p className={styles.deliveryError}>{message.delivery.error}</p>
            ) : null}
          </div>
        ) : null}
        <time className={styles.messageTime} dateTime={message.sentAt}>
          {formatTime(message.sentAt)}
        </time>
      </div>
    </li>
  )
}
