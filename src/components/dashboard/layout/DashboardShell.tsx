"use client"

import type { ReactNode } from "react"
import Link from "next/link"
import { usePathname } from "next/navigation"
import {
  Bot,
  CalendarDays,
  LayoutDashboard,
  ListChecks,
  MessagesSquare,
  Settings,
  Users,
} from "lucide-react"
import type { AgentSettings } from "@/lib/types"
import { AGENT_MODE_LABEL } from "../labels"
import { useAsyncData } from "../hooks/useAsyncData"
import styles from "./DashboardShell.module.css"

const NAV_ITEMS = [
  {
    href: "/dashboard",
    label: "Обзор",
    shortLabel: "Обзор",
    icon: LayoutDashboard,
    exact: true,
  },
  {
    href: "/dashboard/schedule",
    label: "Расписание",
    shortLabel: "Время",
    icon: CalendarDays,
    exact: false,
  },
  {
    href: "/dashboard/patients",
    label: "Пациенты",
    shortLabel: "Люди",
    icon: Users,
    exact: false,
  },
  {
    href: "/dashboard/services",
    label: "Услуги и цены",
    shortLabel: "Услуги",
    icon: ListChecks,
    exact: false,
  },
  {
    href: "/dashboard/conversations",
    label: "Диалоги",
    shortLabel: "Чаты",
    icon: MessagesSquare,
    exact: false,
  },
  {
    href: "/dashboard/settings",
    label: "Настройки агента",
    shortLabel: "Агент",
    icon: Settings,
    exact: false,
  },
  {
    href: "/pilot",
    label: "Тест агента",
    shortLabel: "Тест",
    icon: Bot,
    exact: false,
  },
] as const

export function DashboardShell({ children }: { children: ReactNode }) {
  const pathname = usePathname()
  const { data: settings } = useAsyncData<AgentSettings>(
    "/api/dashboard/agent-settings"
  )

  const isActive = (href: string, exact: boolean) =>
    exact ? pathname === href : pathname.startsWith(href)

  return (
    <div className={styles.shell}>
      <a className={styles.skipLink} href="#main">
        Перейти к содержимому
      </a>

      <header className={styles.mobileBar}>
        <span className={styles.brandName}>DentalFlow</span>
        <span className={styles.clinicName}>Стоматология на Абая</span>
      </header>

      <div className={styles.sidebar}>
        <div className={styles.brand}>
          <span className={styles.brandName}>DentalFlow</span>
          <span className={styles.clinicName}>Стоматология на Абая</span>
        </div>

        <nav aria-label="Разделы админки" className={styles.desktopNav}>
          <ul className={styles.navList}>
            {NAV_ITEMS.map((item) => {
              const active = isActive(item.href, item.exact)
              const Icon = item.icon
              return (
                <li key={item.href}>
                  <Link
                    href={item.href}
                    className={active ? styles.navLinkActive : styles.navLink}
                    aria-current={active ? "page" : undefined}
                  >
                    <Icon size={18} aria-hidden="true" />
                    {item.label}
                  </Link>
                </li>
              )
            })}
          </ul>
        </nav>

        {settings ? (
          <p className={styles.agentMode}>
            Режим агента:{" "}
            <strong className={styles.agentModeValue}>
              {AGENT_MODE_LABEL[settings.mode].toLowerCase()}
            </strong>
          </p>
        ) : null}
      </div>

      <main className={styles.main} id="main">
        {children}
      </main>

      <nav aria-label="Разделы админки" className={styles.mobileNav}>
        <ul className={styles.mobileNavList}>
          {NAV_ITEMS.map((item) => {
            const active = isActive(item.href, item.exact)
            const Icon = item.icon
            return (
              <li key={item.href} className={styles.mobileNavItem}>
                <Link
                  href={item.href}
                  className={
                    active ? styles.mobileNavLinkActive : styles.mobileNavLink
                  }
                  aria-current={active ? "page" : undefined}
                >
                  <Icon size={20} aria-hidden="true" />
                  {item.shortLabel}
                </Link>
              </li>
            )
          })}
        </ul>
      </nav>
    </div>
  )
}
