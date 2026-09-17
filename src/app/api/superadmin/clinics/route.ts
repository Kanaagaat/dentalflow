import { NextResponse } from "next/server"
import { ZodError } from "zod"
import { requirePlatformOwner } from "@/lib/auth/platform"
import {
  createPlatformClinicSchema,
  provisionClinic,
} from "@/lib/platform/provisioning"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

export async function POST(request: Request) {
  const { user, denied } = await requirePlatformOwner(request)
  if (denied) return denied

  try {
    const input = createPlatformClinicSchema.parse(await request.json())
    const result = await provisionClinic(input, user.id)
    return NextResponse.json(result, { status: 201 })
  } catch (error) {
    if (error instanceof ZodError || error instanceof SyntaxError) {
      return NextResponse.json({ error: "Проверьте данные клиники и владельца." }, { status: 400 })
    }
    const message = error instanceof Error ? error.message : "Не удалось создать клинику."
    if (/пароль|логин|Phone number ID|PostgreSQL|WHATSAPP_TOKEN_KEY/i.test(message)) {
      return NextResponse.json({ error: message }, { status: 400 })
    }
    console.error("[superadmin] не удалось создать клинику", { message })
    return NextResponse.json({ error: "Не удалось создать клинику." }, { status: 500 })
  }
}
