import type { Metadata } from "next"
import { ScheduleSettingsScreen } from "@/components/dashboard/schedule/ScheduleSettingsScreen"

export const metadata: Metadata = {
  title: "Настройки расписания — DentalFlow",
}

export default function Page() {
  return <ScheduleSettingsScreen />
}
