"use client"

import Link from "next/link"
import {
  CalendarClock,
  ChevronRight,
  CircleCheck,
  Clock,
  Inbox,
} from "lucide-react"
import type { Overview } from "@/lib/types"
import { PageHeader } from "../layout/PageHeader"
import { Panel } from "../ui/Panel"
import { StatusBadge } from "../ui/StatusBadge"
import { EmptyBlock, ErrorBlock, LoadingRows } from "../ui/States"
import { useAsyncData } from "../hooks/useAsyncData"
import {
  APPOINTMENT_STATUS_LABEL,
  APPOINTMENT_STATUS_TONE,
  HANDOFF_REASON_LABEL,
} from "../labels"
import { formatDayTime, formatRelativeTime, formatWaiting } from "../format"
import styles from "./OverviewScreen.module.css"

export function OverviewScreen() {
  const { data, error, isLoading, reload } =
    // Обзор — экран, который держат открытым весь день: новые обращения и
    // очередь передачи человеку должны появляться на нём сами.
    useAsyncData<Overview>("/api/dashboard/overview", 30_000)

  return (
    <>
      <PageHeader
        title="Обзор"
        description="Что требует ответа сейчас и какие приемы впереди."
      />

      {error ? <ErrorBlock message={error} onRetry={reload} /> : null}

      {isLoading && !data ? (
        <div className={styles.loading}>
          <LoadingRows rows={2} label="Загружаем сводку…" />
          <LoadingRows rows={3} label="Загружаем очередь диалогов…" />
        </div>
      ) : null}

      {data ? (
        <div className={styles.page}>
          <div className={styles.stats}>
            <Stat
              href="/dashboard/conversations?status=needs_human"
              value={data.handoffQueueCount}
              label="Ждут человека"
            />
            <Stat
              href="/dashboard/conversations?status=new"
              value={data.newConversationsCount}
              label="Новые обращения"
            />
            <Stat
              href="/dashboard/conversations?status=lost"
              value={data.lostConversationsCount}
              label="Потерянные диалоги"
            />
          </div>

          <div className={styles.columns}>
            <div className={styles.primary}>
              <Panel
                title="Очередь передачи человеку"
                description="Агент остановил автоответы и ждет вашего ответа."
                bleed
              >
                {data.handoffQueue.length === 0 ? (
                  <EmptyBlock
                    icon={<CircleCheck size={22} aria-hidden="true" />}
                    title="Очередь пуста"
                    description="Все обращения обрабатывает агент. Как только понадобится человек, диалог появится здесь."
                  />
                ) : (
                  <ul className={styles.rows}>
                    {data.handoffQueue.map((item) => (
                      <li key={item.id}>
                        <Link
                          href={`/dashboard/conversations?id=${item.id}`}
                          className={styles.row}
                        >
                          <span className={styles.rowMain}>
                            <span className={styles.rowTitle}>
                              {item.patientName}
                            </span>
                            <span className={styles.rowReason}>
                              {item.handoffReason
                                ? HANDOFF_REASON_LABEL[item.handoffReason]
                                : "Причина не указана"}
                            </span>
                            <span className={styles.rowPreview}>
                              {item.lastMessagePreview}
                            </span>
                          </span>
                          <span className={styles.rowSide}>
                            {item.waitingMinutes !== null ? (
                              <StatusBadge
                                tone={
                                  item.waitingMinutes >= 30 ? "danger" : "warning"
                                }
                                icon={<Clock size={14} aria-hidden="true" />}
                              >
                                {formatWaiting(item.waitingMinutes)}
                              </StatusBadge>
                            ) : null}
                            <ChevronRight
                              className={styles.chevron}
                              size={18}
                              aria-hidden="true"
                            />
                          </span>
                        </Link>
                      </li>
                    ))}
                  </ul>
                )}
              </Panel>

              <Panel title="Новые обращения" bleed>
                {data.newConversations.length === 0 ? (
                  <EmptyBlock
                    icon={<Inbox size={22} aria-hidden="true" />}
                    title="Новых обращений нет"
                  />
                ) : (
                  <ul className={styles.rows}>
                    {data.newConversations.map((item) => (
                      <li key={item.id}>
                        <Link
                          href={`/dashboard/conversations?id=${item.id}`}
                          className={styles.row}
                        >
                          <span className={styles.rowMain}>
                            <span className={styles.rowTitle}>
                              {item.patientName}
                            </span>
                            <span className={styles.rowPreview}>
                              {item.lastMessagePreview}
                            </span>
                            <span className={styles.rowReason}>
                              {formatRelativeTime(item.lastMessageAt)}
                            </span>
                          </span>
                          <ChevronRight
                            className={styles.chevron}
                            size={18}
                            aria-hidden="true"
                          />
                        </Link>
                      </li>
                    ))}
                  </ul>
                )}
              </Panel>
            </div>

            <div className={styles.side}>
              <Panel title="Ближайшие записи" bleed>
                {data.upcomingAppointments.length === 0 ? (
                  <EmptyBlock
                    icon={<CalendarClock size={22} aria-hidden="true" />}
                    title="Записей пока нет"
                    description="Новые записи появятся здесь сразу после подтверждения пациентом."
                  />
                ) : (
                  <ul className={styles.rows}>
                    {data.upcomingAppointments.map((item) => (
                      <li key={item.id} className={styles.staticRow}>
                        <span className={styles.rowMain}>
                          <span className={styles.rowTime}>
                            {formatDayTime(item.start)}
                          </span>
                          <span className={styles.rowTitle}>
                            {item.patientName}
                          </span>
                          <span className={styles.rowPreview}>
                            {item.serviceName}
                          </span>
                        </span>
                        <span className={styles.statusBadges}>
                          <StatusBadge tone={APPOINTMENT_STATUS_TONE[item.status]}>
                            {APPOINTMENT_STATUS_LABEL[item.status]}
                          </StatusBadge>
                          {item.rescheduledAt ? (
                            <StatusBadge tone="accent">Перенесена</StatusBadge>
                          ) : null}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </Panel>
            </div>
          </div>
        </div>
      ) : null}
    </>
  )
}

function Stat({
  href,
  value,
  label,
}: {
  href: string
  value: number
  label: string
}) {
  return (
    <Link href={href} className={styles.stat}>
      <span className={styles.statValue}>{value}</span>
      <span className={styles.statLabel}>
        {label}
        <ChevronRight size={15} aria-hidden="true" />
      </span>
    </Link>
  )
}
