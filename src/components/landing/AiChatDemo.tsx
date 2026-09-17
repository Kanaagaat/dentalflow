"use client"

import { useEffect, useRef, useState } from "react"
import styles from "./Landing.module.css"

const MESSAGES = [
  { from: "user", text: "Здравствуйте! Хочу записаться на чистку зубов 🦷", time: "10:12" },
  {
    from: "ai",
    text: "👋 Здравствуйте! С радостью помогу записаться.\nПрофессиональная гигиена — 18 000 ₸, занимает около часа.",
    time: "10:12",
  },
  { from: "user", text: "А когда есть свободное время на этой неделе?", time: "10:13" },
  {
    from: "ai",
    text: "🗓 Ближайшие свободные окна:\n• Чт, 18 сент — 14:30\n• Пт, 19 сент — 11:00\nКакое вам удобнее?",
    time: "10:13",
  },
  { from: "user", text: "Давайте пятницу в 11", time: "10:14" },
  {
    from: "ai",
    text: "✅ Записал вас на пятницу, 19 сентября, 11:00 к гигиенисту.\nНапомню за 2 часа до визита 🔄",
    time: "10:14",
  },
] as const

export function AiChatDemo() {
  const [visible, setVisible] = useState(0)
  const [typing, setTyping] = useState(false)
  const sectionRef = useRef<HTMLDivElement>(null)
  const chatRef = useRef<HTMLDivElement>(null)
  const timeoutRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const startedRef = useRef(false)

  useEffect(() => {
    function tick(currentVisible: number) {
      if (currentVisible >= MESSAGES.length) {
        timeoutRef.current = setTimeout(() => {
          setVisible(0)
          setTyping(false)
          timeoutRef.current = setTimeout(() => tick(0), 700)
        }, 3400)
        return
      }
      const next = MESSAGES[currentVisible]
      if (next.from === "ai") {
        setTyping(true)
        timeoutRef.current = setTimeout(() => {
          setTyping(false)
          setVisible(currentVisible + 1)
          timeoutRef.current = setTimeout(() => tick(currentVisible + 1), 900)
        }, 1250)
      } else {
        setVisible(currentVisible + 1)
        timeoutRef.current = setTimeout(() => tick(currentVisible + 1), 1100)
      }
    }

    const target = sectionRef.current
    if (!target || typeof IntersectionObserver === "undefined") {
      timeoutRef.current = setTimeout(() => tick(0), 700)
      return () => clearTimeout(timeoutRef.current)
    }

    // Диалог стартует, когда телефон реально показался на экране, а не сразу
    // при загрузке страницы — иначе половина демо проигрывается ниже фолда.
    const observer = new IntersectionObserver(
      (entries) => {
        if (!startedRef.current && entries.some((entry) => entry.isIntersecting)) {
          startedRef.current = true
          observer.disconnect()
          timeoutRef.current = setTimeout(() => tick(0), 450)
        }
      },
      { threshold: 0.35 },
    )
    observer.observe(target)

    return () => {
      observer.disconnect()
      clearTimeout(timeoutRef.current)
    }
  }, [])

  useEffect(() => {
    const el = chatRef.current
    if (el) el.scrollTop = el.scrollHeight
  }, [visible, typing])

  const shown = MESSAGES.slice(0, visible)

  return (
    <div ref={sectionRef} className={styles.phone}>
      <div className={styles.phoneHead}>
        <span className={styles.phoneAvatar}>AI</span>
        <div>
          <div className={styles.phoneTitle}>AI-администратор</div>
          <div className={styles.phoneStatus}>
            <span className={styles.onlineDot} />
            онлайн · отвечает за секунды
          </div>
        </div>
      </div>
      <div ref={chatRef} className={styles.chatBody}>
        {shown.map((message, index) =>
          message.from === "user" ? (
            <div key={index} className={styles.bubbleUserWrap}>
              <div className={styles.bubbleUser}>{message.text}</div>
              <div className={styles.bubbleTime}>{message.time}</div>
            </div>
          ) : (
            <div key={index} className={styles.bubbleAiWrap}>
              <div className={styles.bubbleAi}>{message.text}</div>
              <div className={styles.bubbleTimeRight}>{message.time} · ✓✓</div>
            </div>
          ),
        )}
        {typing ? (
          <div className={styles.typingWrap}>
            <div className={styles.typingBubble}>
              <span className={styles.typingDot} />
              <span className={styles.typingDot} />
              <span className={styles.typingDot} />
            </div>
          </div>
        ) : null}
      </div>
    </div>
  )
}
