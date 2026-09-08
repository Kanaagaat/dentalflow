import type { ReactNode } from "react"
import { redirect } from "next/navigation"
import { DashboardShell } from "@/components/dashboard/layout/DashboardShell"
import { currentUser } from "@/lib/auth/session"
import { dentalRepository } from "@/lib/data/repository"

/**
 * Проверка входа для всех страниц админки.
 *
 * `src/proxy.ts` только смотрит на наличие куки и может исполняться отдельно от
 * приложения; здесь сессия проверяется по базе. Без этого страница с переписками
 * пациентов отрисовалась бы для любого, кто подставил куку с произвольным
 * значением.
 */
export default async function DashboardLayout({ children }: { children: ReactNode }) {
  const user = await currentUser()
  if (!user) redirect("/login")

  const clinic = await dentalRepository.getClinic(user.clinicId).catch(() => null)

  return (
    <DashboardShell
      clinicName={clinic?.name ?? "Клиника"}
      userEmail={user.email}
    >
      {children}
    </DashboardShell>
  )
}
