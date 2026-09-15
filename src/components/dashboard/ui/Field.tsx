"use client"

import type { ComponentPropsWithRef, ReactNode } from "react"
import styles from "./Field.module.css"

export function Field({
  label,
  htmlFor,
  hint,
  error,
  children,
}: {
  label: string
  htmlFor: string
  hint?: string
  error?: string
  children: ReactNode
}) {
  return (
    <div className={styles.field}>
      <label className={styles.label} htmlFor={htmlFor}>
        {label}
      </label>
      {hint ? (
        <p className={styles.hint} id={`${htmlFor}-hint`}>
          {hint}
        </p>
      ) : null}
      {/*
        Обёртка нужна ради выравнивания: у поля с подсказкой подпись занимает
        две строки, и без неё соседний инпут в той же строке формы вставал
        выше. Обёртка прижимает сам инпут к низу ячейки, поэтому все поля
        строки лежат на одной линии независимо от длины подписей.
      */}
      <div className={styles.controlSlot}>{children}</div>
      {error ? (
        <p className={styles.error} id={`${htmlFor}-error`} role="alert">
          {error}
        </p>
      ) : null}
    </div>
  )
}

// ComponentPropsWithRef, а не InputHTMLAttributes: полю иногда нужен ref —
// например, чтобы форма записи перевела фокус на врача из объяснения конфликта.
export function TextInput({
  className,
  ...rest
}: ComponentPropsWithRef<"input">) {
  return (
    <input className={[styles.control, className].filter(Boolean).join(" ")} {...rest} />
  )
}

export function Select({
  className,
  children,
  ...rest
}: ComponentPropsWithRef<"select">) {
  return (
    <select
      className={[styles.control, styles.select, className].filter(Boolean).join(" ")}
      {...rest}
    >
      {children}
    </select>
  )
}

export function TextArea({
  className,
  ...rest
}: ComponentPropsWithRef<"textarea">) {
  return (
    <textarea
      className={[styles.control, styles.textarea, className].filter(Boolean).join(" ")}
      {...rest}
    />
  )
}

export function Switch({
  id,
  checked,
  onChange,
  label,
  description,
  disabled,
}: {
  id: string
  checked: boolean
  onChange: (value: boolean) => void
  label: string
  description?: string
  disabled?: boolean
}) {
  return (
    <label className={styles.switchRow} htmlFor={id}>
      <span className={styles.switchText}>
        <span className={styles.switchLabel}>{label}</span>
        {description ? (
          <span className={styles.switchDescription}>{description}</span>
        ) : null}
      </span>
      <input
        id={id}
        type="checkbox"
        role="switch"
        className={styles.switchInput}
        checked={checked}
        disabled={disabled}
        onChange={(event) => onChange(event.target.checked)}
      />
      <span className={styles.track} aria-hidden="true">
        <span className={styles.thumb} />
      </span>
    </label>
  )
}

export function RadioOption({
  name,
  value,
  checked,
  onChange,
  label,
  description,
  disabled,
}: {
  name: string
  value: string
  checked: boolean
  onChange: (value: string) => void
  label: string
  description?: string
  disabled?: boolean
}) {
  const rowClass = checked ? styles.radioRowChecked : styles.radioRow

  return (
    <label
      className={disabled ? `${rowClass} ${styles.radioRowDisabled}` : rowClass}
    >
      <input
        type="radio"
        className={styles.radioInput}
        name={name}
        value={value}
        checked={checked}
        disabled={disabled}
        onChange={(event) => onChange(event.target.value)}
      />
      <span className={styles.radioText}>
        <span className={styles.switchLabel}>{label}</span>
        {description ? (
          <span className={styles.switchDescription}>{description}</span>
        ) : null}
      </span>
    </label>
  )
}
