import type { Metadata } from "next"
import { Suspense } from "react"
import { ConversationsScreen } from "@/components/dashboard/conversations/ConversationsScreen"
import { PageHeader } from "@/components/dashboard/layout/PageHeader"
import { LoadingRows } from "@/components/dashboard/ui/States"

export const metadata: Metadata = {
  title: "Диалоги — DentalFlow",
}

export default function Page() {
  return (
    <Suspense
      fallback={
        <>
          <PageHeader title="Диалоги" />
          <LoadingRows rows={4} label="Загружаем диалоги…" />
        </>
      }
    >
      <ConversationsScreen
        // Ручная отправка была выключена в production, пока админка стояла
        // открытой. С появлением входа она включена по умолчанию — это
        // единственный способ ответить пациенту в режиме «Черновики».
        manualReplyEnabled={process.env.DASHBOARD_MANUAL_REPLY_ENABLED !== "false"}
      />
    </Suspense>
  )
}
