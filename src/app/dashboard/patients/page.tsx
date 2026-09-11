import type { Metadata } from "next"
import { PatientsScreen } from "@/components/dashboard/patients/PatientsScreen"

export const metadata: Metadata = {
  title: "Пациенты — DentalFlow",
}

export default function Page() {
  return <PatientsScreen />
}
