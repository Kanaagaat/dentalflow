import { redirect } from "next/navigation"
import { SuperadminScreen } from "@/components/superadmin/SuperadminScreen"
import { currentUser } from "@/lib/auth/session"
import { isPlatformOwner } from "@/lib/auth/platform"

export const metadata = { title: "Суперадмин — DentalFlow" }

export default async function SuperadminPage() {
  const user = await currentUser()
  if (!user) redirect("/login")
  if (!(await isPlatformOwner(user))) redirect("/dashboard")

  return <SuperadminScreen userEmail={user.email} />
}
