"use client"

import { useId, useState } from "react"
import styles from "./Landing.module.css"

/**
 * «Что видит владелец клиники»: три экрана админки на демоданных.
 *
 * Цифры и имена вымышленные. Состав экранов повторяет реальные: «Расписание»
 * и очередь диалогов, «Использование» и отсутствие врача.
 */

const TABS = [
  { id: "today", label: "Работа клиники сегодня" },
  { id: "week", label: "Что сделал агент за неделю" },
  { id: "absence", label: "Врач не придёт" },
] as const

type TabId = (typeof TABS)[number]["id"]

export function OwnerShowcase() {
  const [active, setActive] = useState<TabId>("today")
  const baseId = useId()

  return (
    <>
      <div className={styles.pillRow} role="tablist" aria-label="Экраны владельца">
        {TABS.map((tab) => (
          <button
            key={tab.id}
            id={`${baseId}-tab-${tab.id}`}
            type="button"
            role="tab"
            aria-selected={tab.id === active}
            aria-controls={`${baseId}-panel`}
            onClick={() => setActive(tab.id)}
            className={tab.id === active ? `${styles.pill} ${styles.pillActive}` : styles.pill}
          >
            {tab.label}
          </button>
        ))}
      </div>

      <div
        id={`${baseId}-panel`}
        role="tabpanel"
        aria-labelledby={`${baseId}-tab-${active}`}
        className={styles.showcasePanel}
      >
        {active === "today" && <TodayScreen />}
        {active === "week" && <WeekScreen />}
        {active === "absence" && <AbsenceScreen />}
        <p className={styles.ownNote}>Демоданные. В вашей клинике здесь будут реальные записи и диалоги.</p>
      </div>
    </>
  )
}

const APPOINTMENTS = [
  { time: "10:00", patient: "Асель Д.", service: "Осмотр", doctor: "Петров", status: "Подтверждена", tone: "statusDone" },
  { time: "11:30", patient: "Мадина Ж.", service: "Гигиена", doctor: "Сеитова", status: "Подтверждена", tone: "statusDone" },
  { time: "13:00", patient: "Данияр К.", service: "Лечение кариеса", doctor: "Петров", status: "Ждёт подтверждения", tone: "statusProgress" },
  { time: "15:30", patient: "Айгерим Н.", service: "Консультация", doctor: "Сеитова", status: "Подтверждена", tone: "statusDone" },
] as const

const QUEUE = [
  { name: "Руслан Б.", text: "«Хочу поговорить с администратором насчёт рассрочки»", wait: "Ждёт 14 мин", urgent: true },
  { name: "Алия С.", text: "«Опухла щека после удаления»", wait: "Ждёт 6 мин", urgent: true },
  { name: "Ержан М.", text: "«Можно ли перенести на пятницу?»", wait: "Ждёт 2 мин", urgent: false },
] as const

function TodayScreen() {
  return (
    <div className={`${styles.ownGrid} ${styles.fadeIn}`}>
      <section className={styles.ownCard} aria-label="Ближайшие записи">
        <h3 className={styles.ownCardTitle}>Ближайшие записи</h3>
        <ul className={styles.ownList}>
          {APPOINTMENTS.map((item) => (
            <li key={item.time} className={styles.ownRow}>
              <span className={styles.ownTime}>{item.time}</span>
              <div className={styles.ownRowMain}>
                <span className={styles.requestName}>{item.patient}</span>
                <span className={styles.requestMeta}>
                  {item.service} · {item.doctor}
                </span>
              </div>
              <span className={`${styles.statusPill} ${styles[item.tone]}`}>{item.status}</span>
            </li>
          ))}
        </ul>
      </section>

      <section className={styles.ownCard} aria-label="Нужен человек">
        <h3 className={styles.ownCardTitle}>
          Нужен человек <span className={styles.ownCount}>{QUEUE.length}</span>
        </h3>
        <ul className={styles.ownList}>
          {QUEUE.map((item) => (
            <li key={item.name} className={styles.ownRow}>
              <div className={styles.ownRowMain}>
                <span className={styles.requestName}>{item.name}</span>
                <span className={styles.requestText}>{item.text}</span>
              </div>
              <span className={`${styles.statusPill} ${item.urgent ? styles.ownUrgent : styles.statusProgress}`}>
                {item.wait}
              </span>
            </li>
          ))}
        </ul>
        <p className={styles.ownHint}>Сразу видно, кому пора ответить. Остальные диалоги ведёт агент.</p>
      </section>
    </div>
  )
}

const METRICS = [
  { label: "Записей создал агент", value: "27", sub: "за 7 дней" },
  { label: "Сообщений доставлено", value: "438", sub: "в WhatsApp" },
  { label: "Расходы WhatsApp", value: "6 240 ₸", sub: "оценка по доставленным" },
  { label: "Диалоги без сотрудника", value: "81%", sub: "первый ответ за 9 сек" },
] as const

const DAYS = [
  { day: "Пн", value: 3 },
  { day: "Вт", value: 5 },
  { day: "Ср", value: 4 },
  { day: "Чт", value: 6 },
  { day: "Пт", value: 7 },
  { day: "Сб", value: 2 },
  { day: "Вс", value: 0 },
] as const

function WeekScreen() {
  const max = Math.max(...DAYS.map((item) => item.value))
  return (
    <div className={styles.fadeIn}>
      <div className={styles.ownMetrics}>
        {METRICS.map((item) => (
          <div key={item.label} className={styles.ownMetric}>
            <span className={styles.requestMeta}>{item.label}</span>
            <strong className={styles.ownMetricValue}>{item.value}</strong>
            <span className={styles.requestMeta}>{item.sub}</span>
          </div>
        ))}
      </div>

      <section className={styles.ownCard} aria-label="Записи агента по дням">
        <h3 className={styles.ownCardTitle}>Записи агента по дням</h3>
        <div className={styles.ownBars}>
          {DAYS.map((item) => (
            <div key={item.day} className={styles.ownBarCol}>
              <span className={styles.requestMeta}>{item.value}</span>
              <span
                className={styles.ownBar}
                style={{ height: `${Math.max(4, (item.value / max) * 100)}%` }}
              />
              <span className={styles.requestMeta}>{item.day}</span>
            </div>
          ))}
        </div>
      </section>
    </div>
  )
}

const AFFECTED = [
  { time: "10:00", patient: "Асель Д.", service: "Осмотр" },
  { time: "13:00", patient: "Данияр К.", service: "Лечение кариеса" },
  { time: "16:30", patient: "Тимур А.", service: "Консультация" },
] as const

function AbsenceScreen() {
  return (
    <div className={`${styles.ownGrid} ${styles.fadeIn}`}>
      <section className={styles.ownCard} aria-label="Отсутствие врача">
        <h3 className={styles.ownCardTitle}>Врач сегодня не принимает</h3>
        <p className={styles.splitText}>
          Администратор отмечает отсутствие: слоты врача закрываются, остальные врачи
          принимают как обычно.
        </p>
        <div className={styles.ownAlert}>
          <strong>3 записи требуют переноса</strong>
          <span>Петров И. · Терапевт · болезнь</span>
        </div>
        <div className={styles.tagRow}>
          <span className={styles.tag}>слоты закрыты</span>
          <span className={`${styles.tag} ${styles.tagBlue}`}>напоминания на паузе</span>
        </div>
      </section>

      <section className={styles.ownCard} aria-label="Записи без врача">
        <h3 className={styles.ownCardTitle}>Записи без врача</h3>
        <ul className={styles.ownList}>
          {AFFECTED.map((item) => (
            <li key={item.time} className={styles.ownRow}>
              <span className={styles.ownTime}>{item.time}</span>
              <div className={styles.ownRowMain}>
                <span className={styles.requestName}>{item.patient}</span>
                <span className={styles.requestMeta}>{item.service}</span>
              </div>
              <span className={`${styles.statusPill} ${styles.ownUrgent}`}>Напоминание приостановлено</span>
            </li>
          ))}
        </ul>
        <p className={styles.ownHint}>
          Перенесите запись на другое время или к другому врачу, и напоминание уйдёт на новое
          время.
        </p>
      </section>
    </div>
  )
}
