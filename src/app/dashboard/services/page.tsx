import type { Metadata } from "next"
import { ServicesScreen } from "@/components/dashboard/services/ServicesScreen"

export const metadata: Metadata = {
  title: "Услуги и цены — DentalFlow",
}

export default function Page() {
  return <ServicesScreen />
}
