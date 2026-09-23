import { NextResponse, type NextRequest } from "next/server"
import { clinicProfileSchema } from "../_schemas"
import { getClinicProfile, saveClinicProfile } from "@/lib/dashboard-staff"
import { requireSession } from "@/lib/auth/guard"

export async function GET(request: Request) {
  const { user, denied } = await requireSession(request)
  if (denied) return denied

  return NextResponse.json(await getClinicProfile(user.clinicId))
}

export async function PATCH(request: NextRequest) {
  const { user, denied } = await requireSession(request)
  if (denied) return denied

  const parsed = clinicProfileSchema.partial().safeParse(await request.json().catch(() => null))
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Проверьте название клиники, контакты и часовой пояс." },
      { status: 400 }
    )
  }

  return NextResponse.json(await saveClinicProfile(user.clinicId, parsed.data))
}
