"use client"

import Link from "next/link"
import { CalendarCog } from "lucide-react"
import type { AvailabilityException, Schedule, VacationPeriod } from "@/lib/types"
import { PageHeader } from "../layout/PageHeader"
import { AppointmentsPanel } from "./AppointmentsPanel"
import { ErrorBlock } from "../ui/States"
import { useAsyncData } from "../hooks/useAsyncData"
import styles from "./ScheduleScreen.module.css"

/**
 * Календарь приёмов.
 *
 * Рабочие часы, отпуска и разовые исключения переехали на подстраницу
 * `/dashboard/schedule/settings`: на телефоне календарь занимает экран целиком,
 * и шесть полей времени под ним отталкивали вниз то, ради чего страницу
 * открывают каждый день. Расписание сюда всё равно загружается — агенда рисует
 * по нему свободные окна и перерывы.
 */
export function ScheduleScreen() {
  const { data, error, reload } = useAsyncData<Schedule>("/api/dashboard/schedule")
  const vacations = useAsyncData<VacationPeriod[]>("/api/dashboard/vacations")

  const exceptions: AvailabilityException[] = data?.exceptions ?? []

  return (
    <>
      <PageHeader
        title="Расписание"
        description="Агент предлагает пациентам только то время, которое указано здесь."
        action={
          <Link href="/dashboard/schedule/settings" className={styles.settingsLink}>
            <CalendarCog size={18} aria-hidden="true" />
            Настройки расписания
          </Link>
        }
      />

      {error ? <ErrorBlock message={error} onRetry={reload} /> : null}

      <div className={styles.appointments}>
        <AppointmentsPanel
          rules={data?.rules ?? null}
          exceptions={exceptions}
          vacations={vacations.data ?? []}
        />
      </div>
    </>
  )
}
