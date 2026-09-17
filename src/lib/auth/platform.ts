import { NextResponse } from "next/server"
import { hasDatabase, queryOne } from "@/lib/db/client"
import { requireSession, type SessionUser } from "@/lib/auth/guard"

export const PLATFORM_OWNER_ROLE = "platform_owner" as const

interface PlatformMemberRow {
  user_id: string
}

declare global {
  var dentalFlowPlatformOwners: Set<string> | undefined
}

function memoryOwners(): Set<string> {
  globalThis.dentalFlowPlatformOwners ??= new Set()
  return globalThis.dentalFlowPlatformOwners
}

/**
 * Проверяет отдельное глобальное членство. Нельзя выводить его из clinic role:
 * роль owner даёт доступ только к своему tenant и никогда не к другим клиникам.
 */
export async function isPlatformOwner(user: Pick<SessionUser, "id">): Promise<boolean> {
  if (!hasDatabase()) return memoryOwners().has(user.id)

  try {
    const row = await queryOne<PlatformMemberRow>(
      `select user_id from platform_members
        where user_id = $1 and role = $2`,
      [user.id, PLATFORM_OWNER_ROLE],
    )
    return row !== null
  } catch (error) {
    // Между выкладкой кода и миграцией доступ к глобальным данным должен быть
    // закрыт, а не случайно открыт или превращён в 500.
    if ((error as { code?: string }).code === "42P01") return false
    throw error
  }
}

export async function requirePlatformOwner(request?: Request): Promise<
  { user: SessionUser; denied: null } | { user: null; denied: NextResponse }
> {
  const session = await requireSession(request)
  if (session.denied) return session
  if (await isPlatformOwner(session.user)) return session

  return {
    user: null,
    denied: NextResponse.json(
      { error: "Доступ к внутренней панели DentalFlow запрещён." },
      { status: 403 },
    ),
  }
}

/** Только тестовый и локальный in-memory bootstrap, в production не используется. */
export function grantMemoryPlatformOwner(userId: string): void {
  if (hasDatabase()) throw new Error("Глобальную роль в production выдаёт миграция/оператор.")
  memoryOwners().add(userId)
}

export function resetMemoryPlatformOwners(): void {
  globalThis.dentalFlowPlatformOwners = new Set()
}
