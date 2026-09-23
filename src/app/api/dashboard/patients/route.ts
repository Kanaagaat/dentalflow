import { NextResponse, type NextRequest } from "next/server"
import { patientInputError, patientInputSchema } from "../_schemas"
import { listDashboardPatients, mapCorePatient } from "@/lib/dashboard-view"
import { dentalRepository } from "@/lib/data/repository"
import { requireSession } from "@/lib/auth/guard"

export async function GET(request: NextRequest) {
  const { user, denied } = await requireSession(request)
  if (denied) return denied

  const patients = await listDashboardPatients(user.clinicId)
  const query = request.nextUrl.searchParams.get("query")?.trim().toLocaleLowerCase("ru-RU")
  if (!query) return NextResponse.json(patients)

  // Поиск по имени и по номеру одновременно: владелец ищет то по фамилии, то по
  // последним цифрам, и разделять это на два поля незачем.
  const digits = query.replace(/\D/g, "")
  return NextResponse.json(
    patients.filter(
      (patient) =>
        patient.name.toLocaleLowerCase("ru-RU").includes(query) ||
        (digits.length >= 3 && patient.phone.replace(/\D/g, "").includes(digits))
    )
  )
}

export async function POST(request: NextRequest) {
  const { user, denied } = await requireSession(request)
  if (denied) return denied

  const parsed = patientInputSchema.safeParse(await request.json().catch(() => null))
  if (!parsed.success) {
    return NextResponse.json(
      { error: patientInputError(parsed.error, "Проверьте имя и телефон пациента.") },
      { status: 400 }
    )
  }

  try {
    const created = await dentalRepository.createPatient(user.clinicId, parsed.data)
    const [appointments, conversations] = await Promise.all([
      dentalRepository.listAppointments(user.clinicId),
      dentalRepository.listConversations(user.clinicId),
    ])
    return NextResponse.json(
      mapCorePatient(created, appointments, conversations),
      { status: 201 }
    )
  } catch (cause) {
    const message = cause instanceof Error ? cause.message : "Не удалось добавить пациента"
    // Повтор номера — ожидаемый конфликт, а не сбой сервера.
    const status = message.includes("уже есть") ? 409 : 400
    return NextResponse.json({ error: `${message}.` }, { status })
  }
}
