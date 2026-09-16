import type { Metadata } from "next"
import { UsageScreen } from "@/components/dashboard/usage/UsageScreen"

export const metadata: Metadata = {
  title: "Использование и расходы — DentalFlow",
}

export default function Page() {
  return <UsageScreen />
}
