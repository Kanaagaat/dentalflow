import type { Metadata } from "next"
import { AgentSettingsScreen } from "@/components/dashboard/settings/AgentSettingsScreen"

export const metadata: Metadata = {
  title: "Настройки агента — DentalFlow",
}

export default function Page() {
  return <AgentSettingsScreen />
}
