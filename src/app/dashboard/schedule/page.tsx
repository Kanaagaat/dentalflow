import type { Metadata } from "next"
import { ScheduleScreen } from "@/components/dashboard/schedule/ScheduleScreen"

export const metadata: Metadata = {
  title: "Расписание — DentalFlow",
}

export default function Page() {
  return <ScheduleScreen />
}
