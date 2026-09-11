import type { Metadata } from "next"
import type { ReactNode } from "react"
import { Golos_Text } from "next/font/google"
import "./globals.css"

const golosText = Golos_Text({
  subsets: ["cyrillic", "latin"],
  weight: ["400", "500", "600"],
  display: "swap",
  variable: "--font-golos",
})

export const metadata: Metadata = {
  title: "DentalFlow — админка клиники",
  description:
    "Расписание, услуги, диалоги и настройки WhatsApp-агента стоматологии",
}

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="ru" className={golosText.variable}>
      <body>{children}</body>
    </html>
  )
}
