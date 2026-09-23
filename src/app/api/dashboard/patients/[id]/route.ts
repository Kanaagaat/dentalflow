import { NextResponse, type NextRequest } from "next/server"
import { patientInputError, patientPatchSchema } from "../../_schemas"
import {
  ensureStoredPatient,
  isDerivedPatientId,
  mapCorePatient,
} from "@/lib/dashboard-view"
import { dentalRepository } from "@/lib/data/repository"
import { requireSession } from "@/lib/auth/guard"

export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { user, denied } = await requireSession(request)
  if (denied) return denied

  const { id } = await params
  const parsed = patientPatchSchema.safeParse(await request.json().catch(() => null))
  if (!parsed.success) {
    return NextResponse.json(
      { error: patientInputError(parsed.error, "Проверьте данные пациента.") },
      { status: 400 }
    )
  }

  try {
    // Карточка могла быть собрана из записей и диалогов — тогда строки в
    // картотеке ещё нет, и первая правка её создаёт.
    const stored = await ensureStoredPatient(user.clinicId, id)
    if (!stored) {
      return NextResponse.json({ error: "Пациент не найден." }, { status: 404 })
    }
    const updated = await dentalRepository.updatePatient(
      user.clinicId,
      stored.id,
      parsed.data
    )
    const [appointments, conversations] = await Promise.all([
      dentalRepository.listAppointments(user.clinicId),
      dentalRepository.listConversations(user.clinicId),
    ])
    return NextResponse.json(mapCorePatient(updated, appointments, conversations))
  } catch (cause) {
    const message = cause instanceof Error ? cause.message : "Не удалось сохранить пациента"
    if (message.includes("не найден")) {
      return NextResponse.json({ error: "Пациент не найден." }, { status: 404 })
    }
    return NextResponse.json(
      { error: `${message}.` },
      { status: message.includes("уже есть") ? 409 : 400 }
    )
  }
}

export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { user, denied } = await requireSession(request)
  if (denied) return denied

  const { id } = await params
  if (isDerivedPatientId(id)) {
    // Такая карточка не хранится: она собрана из записи или диалога и вернётся
    // в список сразу после удаления. Честнее отказать, чем изобразить успех.
    return NextResponse.json(
      {
        error:
          "Эта карточка собрана из записей и диалогов. Удалите запись пациента, если она ошибочная.",
      },
      { status: 409 }
    )
  }

  const deleted = await dentalRepository.deletePatient(user.clinicId, id)
  if (!deleted) {
    return NextResponse.json({ error: "Пациент не найден." }, { status: 404 })
  }
  // Записи и диалоги остаются: карточка — строка справочника, а не история
  // того, что произошло.
  return new Response(null, { status: 204 })
}
