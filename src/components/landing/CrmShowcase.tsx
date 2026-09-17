"use client"

import { useState } from "react"
import styles from "./Landing.module.css"

const STAGES = [
  "Новые заявки",
  "Запись пациента",
  "Напоминания",
  "Статусы лечения",
  "База клиентов",
]

export function CrmShowcase() {
  const [stage, setStage] = useState(0)

  return (
    <>
      <div className={styles.pillRow}>
        {STAGES.map((label, index) => (
          <button
            key={label}
            type="button"
            onClick={() => setStage(index)}
            className={index === stage ? `${styles.pill} ${styles.pillActive}` : styles.pill}
          >
            {label}
          </button>
        ))}
      </div>

      <div className={styles.showcasePanel}>
        {stage === 0 && <RequestsStage />}
        {stage === 1 && <BookingStage />}
        {stage === 2 && <RemindersStage />}
        {stage === 3 && <StatusesStage />}
        {stage === 4 && <ClientsStage />}
      </div>
    </>
  )
}

function RequestsStage() {
  return (
    <div className={`${styles.cardGrid} ${styles.fadeIn}`}>
      <div className={styles.requestCard}>
        <div className={styles.requestHead}>
          <span className={styles.requestName}>Айгерим Н.</span>
          <span className={`${styles.statusPill} ${styles.statusNew}`}>Новая</span>
        </div>
        <div className={styles.requestMeta}>WhatsApp · +7 700 ••• 12 48</div>
        <div className={styles.requestText}>«Сколько стоит чистка и когда можно?»</div>
      </div>
      <div className={styles.requestCard}>
        <div className={styles.requestHead}>
          <span className={styles.requestName}>Данияр К.</span>
          <span className={`${styles.statusPill} ${styles.statusProgress}`}>Агент отвечает</span>
        </div>
        <div className={styles.requestMeta}>WhatsApp · +7 701 ••• 08 90</div>
        <div className={styles.requestText}>«Болит зуб, нужен осмотр»</div>
      </div>
      <div className={styles.requestCard}>
        <div className={styles.requestHead}>
          <span className={styles.requestName}>Мадина Ж.</span>
          <span className={`${styles.statusPill} ${styles.statusDone}`}>Записана</span>
        </div>
        <div className={styles.requestMeta}>WhatsApp · +7 705 ••• 44 12</div>
        <div className={styles.requestText}>Пятница, 11:00 · гигиена</div>
      </div>
    </div>
  )
}

function BookingStage() {
  return (
    <div className={`${styles.splitPanel} ${styles.fadeIn}`}>
      <div className={styles.splitCopy}>
        <div className={styles.splitTitle}>Запись создаётся после подтверждения пациента</div>
        <p className={styles.splitText}>
          Агент подбирает время по календарю конкретного врача, а слот занимается сразу —
          двойной записи не будет.
        </p>
      </div>
      <div className={styles.detailCard}>
        <div className={styles.detailCardHead}>Новая запись</div>
        <div className={styles.detailRows}>
          <div className={styles.detailRow}>
            <span className={styles.detailLabel}>Пациент</span>
            <span className={styles.detailValue}>Айгерим Н.</span>
          </div>
          <div className={styles.detailRow}>
            <span className={styles.detailLabel}>Услуга</span>
            <span className={styles.detailValue}>Гигиена · 18 000 ₸</span>
          </div>
          <div className={styles.detailRow}>
            <span className={styles.detailLabel}>Врач</span>
            <span className={styles.detailValue}>Гигиенист</span>
          </div>
          <div className={styles.detailRow}>
            <span className={styles.detailLabel}>Время</span>
            <span className={styles.detailValue}>Пт, 19 сент · 11:00</span>
          </div>
        </div>
        <div className={styles.detailConfirmed}>✅ Подтверждено</div>
      </div>
    </div>
  )
}

function RemindersStage() {
  return (
    <div className={`${styles.splitPanel} ${styles.fadeIn}`}>
      <div className={styles.splitCopy}>
        <div className={styles.splitTitle}>Напоминание уходит само за 1–2 часа</div>
        <p className={styles.splitText}>
          Утверждённый WhatsApp-шаблон отправляется без повторов. После переноса напоминание
          приходит заново — на новое время.
        </p>
        <div className={styles.tagRow}>
          <span className={styles.tag}>за 1 час</span>
          <span className={`${styles.tag} ${styles.tagBlue}`}>за 2 часа</span>
        </div>
      </div>
      <div className={styles.eventList}>
        <div className={styles.eventRow}>
          <span className={styles.eventIcon}>🗓</span>
          <div>
            <div className={styles.eventTitle}>Напоминание отправлено</div>
            <div className={styles.eventSub}>Мадина Ж. · сегодня 09:00</div>
          </div>
        </div>
        <div className={styles.eventRow}>
          <span className={`${styles.eventIcon} ${styles.eventIconBlue}`}>🔄</span>
          <div>
            <div className={styles.eventTitle}>Перенос учтён</div>
            <div className={styles.eventSub}>Данияр К. · новое время 15:00</div>
          </div>
        </div>
      </div>
    </div>
  )
}

function StatusesStage() {
  return (
    <div className={`${styles.cardGrid} ${styles.cardGridTight} ${styles.fadeIn}`}>
      <div className={styles.requestCard}>
        <div className={styles.requestHead}>
          <span className={styles.requestName}>Мадина Ж.</span>
          <span className={`${styles.statusPill} ${styles.statusDone}`}>Предстоит</span>
        </div>
        <div className={styles.requestText}>Гигиена · Пт 11:00</div>
      </div>
      <div className={styles.requestCard}>
        <div className={styles.requestHead}>
          <span className={styles.requestName}>Данияр К.</span>
          <span className={`${styles.statusPill} ${styles.statusSuccess}`}>Сделано</span>
        </div>
        <div className={styles.requestText}>Осмотр · Ср 15:00</div>
      </div>
      <div className={styles.requestCard}>
        <div className={styles.requestHead}>
          <span className={styles.requestName}>Айгерим Н.</span>
          <span className={`${styles.statusPill} ${styles.statusProgress}`}>Лечение</span>
        </div>
        <div className={styles.requestText}>Кариес · 2 из 3 визитов</div>
      </div>
    </div>
  )
}

function ClientsStage() {
  return (
    <div className={`${styles.splitPanel} ${styles.fadeIn}`}>
      <div className={styles.splitCopy}>
        <div className={styles.splitTitle}>Картотека, которая не раздваивается</div>
        <p className={styles.splitText}>
          Записи, диалоги и заметки связаны по одному телефону. Агент знает пациента: имя,
          прошлые визиты и будущую запись.
        </p>
      </div>
      <div className={styles.profileCard}>
        <div className={styles.profileHead}>
          <span className={styles.profileAvatar}>АН</span>
          <div>
            <div className={styles.profileName}>Айгерим Н.</div>
            <div className={styles.profilePhone}>+7 700 ••• 12 48</div>
          </div>
        </div>
        <div className={styles.profileStats}>
          <div>
            <div className={`${styles.profileStatValue} ${styles.profileStatTeal}`}>6</div>
            <div className={styles.profileStatLabel}>визитов</div>
          </div>
          <div>
            <div className={`${styles.profileStatValue} ${styles.profileStatBlue}`}>Пт</div>
            <div className={styles.profileStatLabel}>ближайший</div>
          </div>
          <div>
            <div className={styles.profileStatValue}>3&nbsp;мес</div>
            <div className={styles.profileStatLabel}>прошлый</div>
          </div>
        </div>
      </div>
    </div>
  )
}
