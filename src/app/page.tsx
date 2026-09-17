import { redirect } from "next/navigation"
import type { Metadata } from "next"
import { currentUser } from "@/lib/auth/session"
import { LandingPage } from "@/components/landing/LandingPage"

export const metadata: Metadata = {
  title: "DentalFlow — CRM и AI-агент для стоматологии",
  description:
    "Агент отвечает пациентам в WhatsApp 24/7, записывает на приём и напоминает о визите. Вся клиника — в одной CRM.",
}

export default async function Page() {
  if (await currentUser()) redirect("/dashboard")

  return <LandingPage />
}
