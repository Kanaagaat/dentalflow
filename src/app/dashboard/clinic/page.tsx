import type { Metadata } from "next"
import { ClinicScreen } from "@/components/dashboard/clinic/ClinicScreen"

export const metadata: Metadata = {
  title: "Клиника — DentalFlow",
}

export default function Page() {
  return <ClinicScreen />
}
