import { randomUUID } from "node:crypto"
import { z } from "zod"
import { hasDatabase, transaction } from "@/lib/db/client"
import { defaultAgentSettings, defaultAvailability } from "@/lib/data/defaults"
import { hashPassword, passwordProblem } from "@/lib/auth/password"
import { encryptToken } from "@/lib/whatsapp/token-crypto"

const timezoneSchema = z.string().min(1).max(64).refine((value) => {
  try {
    new Intl.DateTimeFormat("ru-RU", { timeZone: value })
    return true
  } catch {
    return false
  }
}, "Неизвестный часовой пояс")

const whatsappSchema = z.object({
  phoneNumberId: z.string().trim().min(1).max(120),
  wabaId: z.string().trim().max(120),
  displayPhone: z.string().trim().max(60),
  accessToken: z.string().max(4_096),
  status: z.enum(["active", "paused"]),
})

export const createPlatformClinicSchema = z.object({
  clinic: z.object({
    name: z.string().trim().min(2).max(200),
    phone: z.string().trim().max(60),
    address: z.string().trim().max(300),
    timezone: timezoneSchema,
  }),
  owner: z.object({
    login: z.string().trim().min(3).max(320),
    password: z.string().min(1).max(256),
  }),
  whatsapp: whatsappSchema.nullable(),
})

export type CreatePlatformClinicInput = z.infer<typeof createPlatformClinicSchema>

export interface ProvisionedClinic {
  clinicId: string
  clinicName: string
  ownerLogin: string
  whatsappConnected: boolean
  agentMode: "draft"
}

function slugify(name: string): string {
  const transliteration: Record<string, string> = {
    а: "a", б: "b", в: "v", г: "g", д: "d", е: "e", ё: "e", ж: "zh", з: "z",
    и: "i", й: "y", к: "k", л: "l", м: "m", н: "n", о: "o", п: "p", р: "r",
    с: "s", т: "t", у: "u", ф: "f", х: "h", ц: "c", ч: "ch", ш: "sh", щ: "sch",
    ъ: "", ы: "y", ь: "", э: "e", ю: "yu", я: "ya", і: "i", ә: "a", ғ: "g",
    қ: "q", ң: "n", ө: "o", ұ: "u", ү: "u", һ: "h",
  }
  const base = [...name.toLowerCase()]
    .map((character) => transliteration[character] ?? character)
    .join("")
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 36)
  return `clinic_${base || "new"}_${randomUUID().slice(0, 8)}`
}

/**
 * Атомарный онбординг нового tenant. Ни частично созданная клиника, ни номер
 * WhatsApp без владельца не останутся в БД, если один из этапов не проходит.
 */
export async function provisionClinic(
  input: CreatePlatformClinicInput,
  platformActorId: string,
): Promise<ProvisionedClinic> {
  if (!hasDatabase()) {
    throw new Error("Для создания клиники подключите PostgreSQL.")
  }
  const passwordError = passwordProblem(input.owner.password)
  if (passwordError) throw new Error(passwordError)

  // Шифруем до начала транзакции: без ключа канал с токеном не должен
  // сохраниться открытым или оставить наполовину заполненную клинику.
  const encryptedToken = input.whatsapp?.accessToken.trim()
    ? encryptToken(input.whatsapp.accessToken)
    : ""
  const passwordHash = await hashPassword(input.owner.password)
  const clinicId = slugify(input.clinic.name)
  const ownerId = `user_${randomUUID()}`
  const settings = defaultAgentSettings()

  try {
    await transaction(async (client) => {
      await client.query(
        `insert into clinics (id, name, timezone, currency, phone, address, pricing_mode)
         values ($1, $2, $3, 'KZT', $4, $5, 'shared')`,
        [clinicId, input.clinic.name, input.clinic.timezone, input.clinic.phone, input.clinic.address],
      )
      await client.query(
        `insert into clinic_settings (clinic_id, mode, language, tone, greeting,
                                      emergency_text, reminders_enabled, reminder_lead_hours)
         values ($1, 'draft', $2, $3, $4, $5, $6, $7)`,
        [
          clinicId,
          settings.language,
          settings.tone,
          settings.greeting,
          settings.emergencyText,
          settings.remindersEnabled,
          settings.reminderLeadHours,
        ],
      )
      for (const rule of defaultAvailability()) {
        await client.query(
          `insert into availability_rules (id, clinic_id, day_of_week, enabled,
                                           start_time, end_time, break_start, break_end, slot_minutes)
           values ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
          [
            `availability_${clinicId}_${rule.dayOfWeek}`,
            clinicId,
            rule.dayOfWeek,
            rule.enabled,
            rule.startTime,
            rule.endTime,
            rule.breakStart,
            rule.breakEnd,
            rule.slotMinutes,
          ],
        )
      }
      await client.query(
        `insert into clinic_billing_settings
           (clinic_id, plan_name, subscription_kzt_minor, included_agent_replies, overage_policy)
         values ($1, 'DentalFlow Standard', 3990000, 1500, 'soft_limit')`,
        [clinicId],
      )
      await client.query(
        `insert into admin_users (id, clinic_id, email, password_hash, role)
         values ($1, $2, $3, $4, 'owner')`,
        [ownerId, clinicId, input.owner.login, passwordHash],
      )
      if (input.whatsapp) {
        await client.query(
          `insert into whatsapp_channels
             (phone_number_id, clinic_id, waba_id, display_phone, access_token_encrypted,
              reminder_template, reminder_language, status)
           values ($1, $2, $3, $4, $5, 'appointment_reminder_ru', 'ru', $6)`,
          [
            input.whatsapp.phoneNumberId,
            clinicId,
            input.whatsapp.wabaId,
            input.whatsapp.displayPhone,
            encryptedToken,
            input.whatsapp.status,
          ],
        )
      }
      await client.query(
        `insert into audit_events (id, clinic_id, actor_id, action, entity_type, entity_id, payload)
         values ($1, $2, $3, 'platform_provisioned_clinic', 'clinic', $2, $4::jsonb)`,
        [
          `audit_${randomUUID()}`,
          clinicId,
          platformActorId,
          JSON.stringify({ hasWhatsApp: Boolean(input.whatsapp), ownerLogin: input.owner.login }),
        ],
      )
    })
  } catch (error) {
    const code = (error as { code?: string }).code
    if (code === "23505") {
      throw new Error("Этот логин или Phone number ID Meta уже привязан к другой клинике.")
    }
    throw error
  }

  return {
    clinicId,
    clinicName: input.clinic.name,
    ownerLogin: input.owner.login,
    whatsappConnected: Boolean(input.whatsapp),
    agentMode: "draft",
  }
}
