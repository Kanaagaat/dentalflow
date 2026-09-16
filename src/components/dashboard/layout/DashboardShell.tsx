"use client"

import type { ReactNode } from "react"
import Link from "next/link"
import { usePathname, useRouter } from "next/navigation"
import {
  Bot,
  ChartNoAxesCombined,
  Building2,
  CalendarCog,
  CalendarDays,
  LayoutDashboard,
  ListChecks,
  LogOut,
  MessagesSquare,
  Settings,
  Users,
} from "lucide-react"
import type { AgentSettings } from "@/lib/types"
import { AGENT_MODE_LABEL } from "../labels"
import { useAsyncData } from "../hooks/useAsyncData"
import { MobileNav, type NavItem } from "./MobileNav"
import styles from "./DashboardShell.module.css"

const NAV_ITEMS: readonly NavItem[] = [
  {
    href: "/dashboard",
    label: "Обзор",
    icon: LayoutDashboard,
    exact: true,
  },
  {
    // Точное совпадение: у расписания есть подстраница настроек, и таб
    // «Расписание» не должен подсвечиваться, когда открыта она.
    href: "/dashboard/schedule",
    label: "Расписание",
    icon: CalendarDays,
    exact: true,
  },
  {
    href: "/dashboard/clinic",
    label: "Клиника",
    icon: Building2,
    exact: false,
  },
  {
    href: "/dashboard/services",
    label: "Услуги и цены",
    icon: ListChecks,
    exact: false,
  },
  {
    href: "/dashboard/conversations",
    label: "Диалоги",
    icon: MessagesSquare,
    exact: false,
  },
  {
    href: "/dashboard/patients",
    label: "Пациенты",
    icon: Users,
    exact: false,
  },
  {
    href: "/dashboard/usage",
    label: "Использование",
    icon: ChartNoAxesCombined,
    exact: false,
  },
  {
    href: "/dashboard/agent-test",
    label: "Проверка агента",
    icon: Bot,
    exact: false,
  },
  {
    href: "/dashboard/settings",
    label: "Настройки агента",
    icon: Settings,
    exact: false,
  },
  {
    href: "/dashboard/schedule/settings",
    label: "Настройки расписания",
    icon: CalendarCog,
    exact: false,
  },
]

/**
 * Страницы, которые занимают экран целиком.
 *
 * У настроек расписания внизу закреплена полоса сохранения — над таб-баром она
 * встала бы во второй этаж и отняла у формы 60 px. Вернуться отсюда можно
 * кнопкой «Расписание» в шапке страницы.
 */
const FULL_SCREEN_ROUTES = new Set(["/dashboard/schedule/settings"])

export function DashboardShell({
  children,
  clinicName,
  userEmail,
}: {
  children: ReactNode
  clinicName: string
  userEmail: string
}) {
  const pathname = usePathname()
  const router = useRouter()
  const { data: settings } = useAsyncData<AgentSettings>(
    "/api/dashboard/agent-settings"
  )
  const agentMode = settings ? AGENT_MODE_LABEL[settings.mode].toLowerCase() : null

  const isActive = (item: NavItem) =>
    item.exact ? pathname === item.href : pathname.startsWith(item.href)

  async function logout() {
    await fetch("/api/auth/logout", { method: "POST" })
    // refresh() сбрасывает кеш роутера: без него страницы админки
    // остались бы отрисованными уже после выхода.
    router.replace("/login")
    router.refresh()
  }

  return (
    <div className={styles.shell}>
      <a className={styles.skipLink} href="#main">
        Перейти к содержимому
      </a>

      <header className={styles.mobileBar}>
        <span className={styles.brandName}>DentalFlow</span>
        <span className={styles.clinicName}>{clinicName}</span>
      </header>

      <div className={styles.sidebar}>
        <div className={styles.brand}>
          <span className={styles.brandName}>DentalFlow</span>
          <span className={styles.clinicName}>{clinicName}</span>
        </div>

        <nav aria-label="Разделы админки" className={styles.desktopNav}>
          <ul className={styles.navList}>
            {NAV_ITEMS.map((item) => {
              const active = isActive(item)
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

        {agentMode ? (
          <p className={styles.agentMode}>
            Режим агента:{" "}
            <strong className={styles.agentModeValue}>{agentMode}</strong>
          </p>
        ) : null}

        <div className={styles.account}>
          <span className={styles.accountEmail} title={userEmail}>
            {userEmail}
          </span>
          <button type="button" className={styles.logout} onClick={logout}>
            <LogOut size={16} aria-hidden="true" />
            Выйти
          </button>
        </div>
      </div>

      <main className={styles.main} id="main">
        {children}
      </main>

      <MobileNav
        isHidden={FULL_SCREEN_ROUTES.has(pathname)}
        items={NAV_ITEMS}
        isActive={isActive}
        agentMode={agentMode}
        userEmail={userEmail}
        onLogout={logout}
      />
    </div>
  )
}
