"use client"

import type { ButtonHTMLAttributes, ReactNode } from "react"
import { LoaderCircle } from "lucide-react"
import styles from "./Button.module.css"

type Variant = "primary" | "secondary" | "ghost" | "danger"

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: Variant
  icon?: ReactNode
  isBusy?: boolean
}

export function Button({
  variant = "secondary",
  icon,
  isBusy = false,
  children,
  className,
  disabled,
  ...rest
}: ButtonProps) {
  return (
    <button
      type="button"
      className={[styles.button, styles[variant], className]
        .filter(Boolean)
        .join(" ")}
      disabled={disabled || isBusy}
      aria-busy={isBusy || undefined}
      {...rest}
    >
      {isBusy ? (
        <LoaderCircle className={styles.spinner} size={18} aria-hidden="true" />
      ) : (
        icon
      )}
      <span>{children}</span>
    </button>
  )
}

interface IconButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  label: string
  icon: ReactNode
  tone?: "neutral" | "danger"
}

export function IconButton({
  label,
  icon,
  tone = "neutral",
  className,
  ...rest
}: IconButtonProps) {
  return (
    <button
      type="button"
      className={[styles.iconButton, styles[`icon_${tone}`], className]
        .filter(Boolean)
        .join(" ")}
      aria-label={label}
      title={label}
      {...rest}
    >
      {icon}
    </button>
  )
}
