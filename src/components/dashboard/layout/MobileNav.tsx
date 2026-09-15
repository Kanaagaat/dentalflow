"use client"

import { useRef, useState } from "react"
import Link from "next/link"
import { LogOut, Menu, X, type LucideIcon } from "lucide-react"
import styles from "./MobileNav.module.css"

export type NavItem = {
  href: string
  label: string
  icon: LucideIcon
  exact: boolean
}

/**
 * Разделы, которые администратор открывает с телефона каждый день.
 *
 * Больше пяти ячеек нижняя панель не вмещает: подписи начинают переноситься, и
 * панель разваливается на две строки. Остальные разделы лежат в «Ещё».
 */
const TAB_HREFS = new Set([
  "/dashboard",
  "/dashboard/schedule",
  "/dashboard/conversations",
  "/dashboard/patients",
])

export function MobileNav({
  items,
  isActive,
  agentMode,
  userEmail,
  isHidden = false,
  onLogout,
}: {
  items: readonly NavItem[]
  isActive: (item: NavItem) => boolean
  agentMode: string | null
  userEmail: string
  /** Подстраница во весь экран: панель уступает место своему действию. */
  isHidden?: boolean
  onLogout: () => void
}) {
  const sheetRef = useRef<HTMLDialogElement>(null)
  const [isSheetOpen, setIsSheetOpen] = useState(false)

  const tabs = items.filter((item) => TAB_HREFS.has(item.href))
  const rest = items.filter((item) => !TAB_HREFS.has(item.href))
  const isRestActive = rest.some(isActive)

  function openSheet() {
    sheetRef.current?.showModal()
    setIsSheetOpen(true)
  }

  function closeSheet() {
    sheetRef.current?.close()
  }

  if (isHidden) return null

  return (
    <>
      <nav aria-label="Разделы админки" className={styles.bar}>
        <ul className={styles.tabs}>
          {tabs.map((item) => {
            const Icon = item.icon
            return (
              <li key={item.href} className={styles.tabItem}>
                <Link
                  href={item.href}
                  className={styles.tab}
                  aria-current={isActive(item) ? "page" : undefined}
                >
                  <span className={styles.tabIcon}>
                    <Icon size={22} aria-hidden="true" />
                  </span>
                  <span className={styles.tabLabel}>{item.label}</span>
                </Link>
              </li>
            )
          })}
          <li className={styles.tabItem}>
            <button
              type="button"
              className={styles.tab}
              data-active={isRestActive || undefined}
              aria-haspopup="dialog"
              aria-expanded={isSheetOpen}
              onClick={openSheet}
            >
              <span className={styles.tabIcon}>
                <Menu size={22} aria-hidden="true" />
              </span>
              <span className={styles.tabLabel}>Ещё</span>
            </button>
          </li>
        </ul>
      </nav>

      <dialog
        ref={sheetRef}
        className={styles.sheet}
        aria-labelledby="mobile-sheet-title"
        onClose={() => setIsSheetOpen(false)}
        // Модальный <dialog> ловит клик по подложке как клик по себе самому:
        // содержимое занимает его целиком, так что сюда попадает только подложка.
        onClick={(event) => {
          if (event.target === event.currentTarget) closeSheet()
        }}
      >
        <div className={styles.sheetBody}>
          <div className={styles.sheetHeader}>
            <h2 id="mobile-sheet-title" className={styles.sheetTitle}>
              Ещё
            </h2>
            <button
              type="button"
              className={styles.sheetClose}
              aria-label="Закрыть"
              onClick={closeSheet}
            >
              <X size={20} aria-hidden="true" />
            </button>
          </div>

          <nav aria-label="Остальные разделы">
            <ul className={styles.sheetLinks}>
              {rest.map((item) => {
                const Icon = item.icon
                return (
                  <li key={item.href}>
                    <Link
                      href={item.href}
                      className={styles.sheetLink}
                      aria-current={isActive(item) ? "page" : undefined}
                      onClick={closeSheet}
                    >
                      <Icon size={20} aria-hidden="true" />
                      {item.label}
                    </Link>
                  </li>
                )
              })}
            </ul>
          </nav>

          <div className={styles.sheetFooter}>
            {agentMode ? (
              <p className={styles.agentMode}>
                Режим агента: <strong>{agentMode}</strong>
              </p>
            ) : null}
            <div className={styles.account}>
              <span className={styles.accountEmail} title={userEmail}>
                {userEmail}
              </span>
              <button type="button" className={styles.logout} onClick={onLogout}>
                <LogOut size={16} aria-hidden="true" />
                Выйти
              </button>
            </div>
          </div>
        </div>
      </dialog>
    </>
  )
}
