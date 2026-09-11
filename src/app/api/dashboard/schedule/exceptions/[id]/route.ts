import { NextResponse } from "next/server"
import { deleteException } from "../../../_store"

export async function DELETE(
  _request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params
  if (!deleteException(id)) {
    return NextResponse.json({ error: "Исключение не найдено." }, { status: 404 })
  }

  return new NextResponse(null, { status: 204 })
}
