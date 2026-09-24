"use client"

import { useEffect, useRef } from "react"
import styles from "./Landing.module.css"

// Ролик лежит в Vercel Blob (стор dentalflow-media), а не в public/: 5 МБ
// бинарника в git раздували бы репозиторий при каждой перезаписи. Кэш на год,
// поэтому новый ролик загружается под новым именем, а не поверх старого.
const BLOB = "https://rkcylqcc4va2ybsc.public.blob.vercel-storage.com/landing"
const VIDEO_SRC = `${BLOB}/dentalflow-launch-2026-09-25.mp4`
const POSTER_SRC = `${BLOB}/dentalflow-launch-2026-09-25-poster.jpg`

export function DemoVideo() {
  const videoRef = useRef<HTMLVideoElement>(null)

  useEffect(() => {
    const video = videoRef.current
    if (!video || typeof IntersectionObserver === "undefined") return
    // Кто просил меньше движения, видит постер и запускает ролик сам.
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return

    // Ролик грузится и играет, только когда виден: preload="none" не тянет 5 МБ
    // на каждый заход, а за пределами экрана ролик встаёт на паузу.
    let visible = false
    const observer = new IntersectionObserver(
      ([entry]) => {
        visible = entry.isIntersecting
        if (visible) void video.play().catch(() => {})
        else video.pause()
      },
      { threshold: 0.35 },
    )
    // Пауза, пока ролик на экране, — это посетитель нажал «стоп». Дальше не
    // запускаем его сами при каждой прокрутке.
    const onPause = () => {
      if (visible) observer.disconnect()
    }

    observer.observe(video)
    video.addEventListener("pause", onPause)
    return () => {
      observer.disconnect()
      video.removeEventListener("pause", onPause)
    }
  }, [])

  return (
    <div className={styles.videoFrame}>
      <div className={styles.videoInner}>
        <video
          ref={videoRef}
          className={styles.video}
          src={VIDEO_SRC}
          poster={POSTER_SRC}
          muted
          loop
          playsInline
          controls
          preload="none"
          aria-label="Демо DentalFlow: агент записывает пациента в переписке, затем диалоги, расписание, пациенты, цены и настройки агента"
        />
      </div>
    </div>
  )
}
