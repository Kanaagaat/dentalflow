import type { Metadata } from "next"
import { OverviewScreen } from "@/components/dashboard/overview/OverviewScreen"

export const metadata: Metadata = {
  title: "Обзор — DentalFlow",
}

export default function Page() {
  return <OverviewScreen />
}
