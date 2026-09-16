import type { Metadata, Viewport } from "next"
import type { ReactNode } from "react"
import { Analytics } from "@vercel/analytics/next"
import "./globals.css"

export const metadata: Metadata = {
  title: "DentalFlow — админка клиники",
  description:
    "Расписание, услуги, диалоги и настройки WhatsApp-агента стоматологии",
}

// viewport-fit=cover включает env(safe-area-inset-*): без него нижняя панель
// на iPhone без кнопки «Домой» уходит под полоску жеста.
export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: "#ffffff",
}

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="ru">
      <body>
        {children}
        <Analytics />
      </body>
    </html>
  )
}
