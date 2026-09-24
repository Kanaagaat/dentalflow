import { NextResponse } from "next/server"
import { requireSession } from "@/lib/auth/guard"
import { hasDatabase, query } from "@/lib/db/client"

const SAMPLES = 5

/**
 * Задержка до базы, измеренная там, где выполняется функция.
 *
 * Из браузера её не увидеть: в замер входит сеть до Vercel, а она у клиник в
 * Казахстане сама по себе гуляет на сотни миллисекунд. Функции должны стоять
 * рядом с базой (README, «Регион»), и этот адрес показывает, так ли это: регион
 * функции и время нескольких `select 1` подряд. Первый замер может включать
 * открытие соединения, если пул инстанса был пуст.
 */
export async function GET(request: Request) {
  const { denied } = await requireSession(request)
  if (denied) return denied

  const region = process.env.VERCEL_REGION ?? null
  if (!hasDatabase()) return NextResponse.json({ region, database: false })

  const selectOneMs: number[] = []
  for (let attempt = 0; attempt < SAMPLES; attempt += 1) {
    const started = performance.now()
    await query("select 1")
    selectOneMs.push(Math.round(performance.now() - started))
  }
  return NextResponse.json({ region, database: true, selectOneMs })
}
