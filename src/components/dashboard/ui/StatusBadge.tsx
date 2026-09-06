import type { ReactNode } from "react"
import type { Tone } from "../labels"
import styles from "./StatusBadge.module.css"

interface StatusBadgeProps {
  tone: Tone
  icon?: ReactNode
  children: ReactNode
}

export function StatusBadge({ tone, icon, children }: StatusBadgeProps) {
  return (
    <span className={`${styles.badge} ${styles[tone]}`}>
      {icon ? (
        <span className={styles.icon} aria-hidden="true">
          {icon}
        </span>
      ) : null}
      {children}
    </span>
  )
}
