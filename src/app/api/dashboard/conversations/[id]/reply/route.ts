import { NextResponse, type NextRequest } from "next/server"
import { dentalRepository } from "@/lib/data/repository"
import { DEMO_CLINIC_ID } from "@/lib/data/seed"
import { mapCoreConversation } from "@/lib/dashboard-view"
import { deliverMessage } from "@/lib/whatsapp/delivery"
import { conversationReplySchema } from "../../../_schemas"
import type { ConversationReplyResult } from "@/lib/types"

/**
 * Отправка ответа пациенту из админки.
 *
 * До этого в режиме «Черновики» ответ агента оставался в базе: пациент видел
 * молчание, а у владельца не было ни одной кнопки, чтобы это исправить. Здесь
 * два случая — свой текст и отправка готового черновика агента.
 */
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  if (process.env.NODE_ENV === "production") {
    return NextResponse.json(
      { error: "Ручная отправка отключена до подключения авторизации админки." },
      { status: 503 }
    )
  }

  const { id } = await params
  const conversation = dentalRepository.getConversation(DEMO_CLINIC_ID, id)
  if (!conversation) {
    return NextResponse.json({ error: "Диалог не найден." }, { status: 404 })
  }

  let body: unknown
  try {
    body = await request.json()
  } catch {
    return NextResponse.json({ error: "Некорректный запрос." }, { status: 400 })
  }

  const parsed = conversationReplySchema.safeParse(body)
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Укажите либо текст ответа, либо черновик агента." },
      { status: 400 }
    )
  }

  let messageId: string
  let text: string

  if (parsed.data.messageId) {
    const draft = dentalRepository.getMessage(DEMO_CLINIC_ID, id, parsed.data.messageId)
    if (!draft) {
      return NextResponse.json({ error: "Черновик не найден." }, { status: 404 })
    }
    if (draft.role === "patient") {
      return NextResponse.json(
        { error: "Это сообщение пациента, его нельзя отправить." },
        { status: 400 }
      )
    }
    if (draft.deliveryStatus === "sent") {
      return NextResponse.json(
        { error: "Это сообщение уже отправлено пациенту." },
        { status: 409 }
      )
    }
    messageId = draft.id
    text = draft.body
  } else {
    text = (parsed.data.text ?? "").trim()
    if (!text) {
      return NextResponse.json({ error: "Текст ответа пустой." }, { status: 400 })
    }
    const created = dentalRepository.addMessage(DEMO_CLINIC_ID, id, {
      role: "staff",
      body: text,
    })
    messageId = created.id
    // Владелец пишет сам — дальше отвечает он, иначе агент заговорит поверх.
    if (conversation.status !== "human_active") {
      dentalRepository.takeConversation(DEMO_CLINIC_ID, id)
    }
  }

  const delivery = await deliverMessage({
    clinicId: DEMO_CLINIC_ID,
    conversationId: id,
    messageId,
    to: conversation.phoneMasked,
    body: text,
  })

  const result: ConversationReplyResult = {
    conversation: mapCoreConversation(
      dentalRepository.getConversation(DEMO_CLINIC_ID, id) ?? conversation
    ),
    delivery,
  }
  return NextResponse.json(result)
}
