import type { ReactNode } from "react"
import styles from "./Panel.module.css"

interface PanelProps {
  title: string
  description?: string
  action?: ReactNode
  headingId?: string
  bleed?: boolean
  /** Шапка прилипает к верху окна: нужна там, где она содержит поиск. */
  stickyHeader?: boolean
  children: ReactNode
}

export function Panel({
  title,
  description,
  action,
  headingId,
  bleed = false,
  stickyHeader = false,
  children,
}: PanelProps) {
  return (
    <section className={styles.panel} aria-labelledby={headingId}>
      <div className={stickyHeader ? styles.headerSticky : styles.header}>
        <div className={styles.heading}>
          <h2 className={styles.title} id={headingId}>
            {title}
          </h2>
          {description ? <p className={styles.description}>{description}</p> : null}
        </div>
        {action ? <div className={styles.action}>{action}</div> : null}
      </div>
      <div className={bleed ? styles.bodyBleed : styles.body}>{children}</div>
    </section>
  )
}
