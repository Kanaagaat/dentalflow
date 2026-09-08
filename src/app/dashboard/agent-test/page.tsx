import type { Metadata } from "next"
import { AgentTestScreen } from "@/components/dashboard/agent-test/AgentTestScreen"

export const metadata: Metadata = {
  title: "Проверка агента — DentalFlow",
}

export default function Page() {
  return <AgentTestScreen />
}
