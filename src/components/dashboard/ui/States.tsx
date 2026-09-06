"use client"

import type { ReactNode } from "react"
import { RotateCcw, TriangleAlert } from "lucide-react"
import { Button } from "./Button"
import styles from "./States.module.css"

export function LoadingRows({
  rows = 3,
  label = "Загружаем данные…",
}: {
  rows?: number
  label?: string
}) {
  return (
    <div className={styles.loading} aria-busy="true" aria-live="polite">
      <span className="visually-hidden">{label}</span>
      {Array.from({ length: rows }, (_, index) => (
        <div className={styles.skeletonRow} key={index} aria-hidden="true">
          <div className={styles.skeletonLineWide} />
          <div className={styles.skeletonLineNarrow} />
        </div>
      ))}
    </div>
  )
}

export function ErrorBlock({
  message,
  onRetry,
}: {
  message: string
  onRetry?: () => void
}) {
  return (
    <div className={styles.error} role="alert">
      <TriangleAlert className={styles.errorIcon} size={20} aria-hidden="true" />
      <div className={styles.errorText}>
        <p className={styles.errorTitle}>Не удалось загрузить данные</p>
        <p className={styles.errorMessage}>{message}</p>
      </div>
      {onRetry ? (
        <Button
          onClick={onRetry}
          icon={<RotateCcw size={18} aria-hidden="true" />}
        >
          Повторить
        </Button>
      ) : null}
    </div>
  )
}

export function EmptyBlock({
  icon,
  title,
  description,
  action,
}: {
  icon?: ReactNode
  title: string
  description?: string
  action?: ReactNode
}) {
  return (
    <div className={styles.empty}>
      {icon ? (
        <span className={styles.emptyIcon} aria-hidden="true">
          {icon}
        </span>
      ) : null}
      <p className={styles.emptyTitle}>{title}</p>
      {description ? <p className={styles.emptyText}>{description}</p> : null}
      {action ? <div className={styles.emptyAction}>{action}</div> : null}
    </div>
  )
}

export function FormMessage({
  tone,
  children,
}: {
  tone: "success" | "danger"
  children: ReactNode
}) {
  return (
    <p
      className={tone === "success" ? styles.successMessage : styles.dangerMessage}
      role={tone === "danger" ? "alert" : "status"}
    >
      {children}
    </p>
  )
}
