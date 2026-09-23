import { z } from "zod"
import { birthDateProblem, latestBirthDateKey } from "@/lib/data/birth-date"

/**
 * Время «ЧЧ:ММ». Раньше проходило любое «99:99», и ошибку находила база —
 * администратор получал 500 вместо объяснения. Конец раньше начала база тоже
 * отвергает, поэтому и это проверяется здесь.
 */
const clockSchema = z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$|^24:00$/)

const timeRangeSchema = z
  .object({ start: clockSchema, end: clockSchema })
  .refine((range) => range.start < range.end, "Начало должно быть раньше конца")

export const servicePriceSchema = z.object({
  type: z.enum(["fixed", "range"]),
  amount: z.number().nonnegative().nullable(),
  minAmount: z.number().nonnegative().nullable(),
  maxAmount: z.number().nonnegative().nullable(),
  currency: z.string().min(1),
})

export const serviceReferralSchema = z.object({
  specialistName: z.string().min(1).max(200),
  phone: z.string().min(1).max(60),
  message: z.string().min(1).max(1000),
})

export const serviceInputSchema = z.object({
  name: z.string().min(1).max(200),
  description: z.string().max(2000),
  agentNotes: z.string().max(2000).optional(),
  isActive: z.boolean(),
  price: servicePriceSchema,
  // 0 присылает экран для неактивной услуги (сохраняется как 15). Больше 240
  // база не принимает: длиннее приём расписание на слоты не разложит.
  durationMinutes: z.number().int().min(0).max(240),
  referral: serviceReferralSchema.nullable(),
})

const dayRuleSchema = z.object({
  weekday: z.union([
    z.literal(1),
    z.literal(2),
    z.literal(3),
    z.literal(4),
    z.literal(5),
    z.literal(6),
    z.literal(7),
  ]),
  isWorkingDay: z.boolean(),
  intervals: z.array(timeRangeSchema),
  breaks: z.array(timeRangeSchema),
})

/** Неделя целиком: экран всегда присылает все семь дней. */
export const weekRulesSchema = z.array(dayRuleSchema).length(7)

export const availabilityRulesSchema = z.object({
  rules: weekRulesSchema,
})

/**
 * Часовой пояс проверяется через Intl, а не по списку: с неизвестной зоной
 * подбор слотов падает при первом же обращении пациента, а сохранение до этого
 * прошло бы успешно.
 */
const timezoneSchema = z
  .string()
  .min(1)
  .max(64)
  .refine((value) => {
    try {
      new Intl.DateTimeFormat("ru-RU", { timeZone: value })
      return true
    } catch {
      return false
    }
  }, "Неизвестный часовой пояс")

export const clinicProfileSchema = z.object({
  name: z.string().min(1).max(200),
  phone: z.string().max(60),
  address: z.string().max(300),
  timezone: timezoneSchema,
  pricingMode: z.enum(["shared", "per_staff"]),
})

export const staffServiceRateSchema = z.object({
  serviceId: z.string().min(1).max(200),
  /** null — услуга оказывается по общей цене клиники. */
  price: servicePriceSchema.nullable(),
  // Верхняя граница совпадает с проверкой в базе: длиннее приём расписание
  // всё равно не разложит на слоты.
  durationMinutes: z.number().int().min(15).max(240).nullable(),
})

export const staffInputSchema = z.object({
  firstName: z.string().min(1).max(100),
  lastName: z.string().max(100),
  specialty: z.string().max(100),
  isActive: z.boolean(),
  scheduleMode: z.enum(["clinic", "custom"]),
  schedule: weekRulesSchema,
  services: z.array(staffServiceRateSchema).max(300),
})

export const exceptionInputSchema = z.object({
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  type: z.enum(["day_off", "time_block", "extra_hours"]),
  range: timeRangeSchema.nullable(),
  reason: z.string().max(300),
})

export const agentSettingsSchema = z.object({
  mode: z.enum(["draft", "auto", "paused"]),
  tone: z.enum(["friendly", "neutral", "formal"]),
  language: z.enum(["ru", "en", "kk", "ru_kk"]),
  greetingText: z.string().min(1).max(1000),
  emergencyText: z.string().min(1).max(1000),
})

/**
 * Ответ администратора: либо собственный текст, либо отправка черновика,
 * который агент уже сохранил в диалоге. Ровно одно из двух.
 */
export const conversationReplySchema = z
  .object({
    text: z.string().min(1).max(4096).optional(),
    messageId: z.string().min(1).optional(),
  })
  .refine((value) => Boolean(value.text?.trim()) !== Boolean(value.messageId), {
    message: "Укажите либо текст ответа, либо черновик агента.",
  })

/**
 * Ручная запись из админки.
 *
 * Дата и время приходят раздельно и в часовом поясе клиники, а не готовой
 * меткой UTC: браузер администратора может стоять в другом поясе, и запись,
 * собранная на клиенте, встала бы в календарь на несколько часов мимо.
 */
export const appointmentInputSchema = z.object({
  patientName: z.string().trim().min(2).max(200),
  patientPhone: z.string().trim().min(5).max(40),
  serviceId: z.string().min(1).max(200),
  /** null — сотрудники в клинике не заведены, приём занимает всю клинику. */
  staffId: z.string().min(1).max(200).nullable().optional(),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  time: clockSchema,
  /** Пусто — берётся длительность услуги, у врача может быть своя. */
  durationMinutes: z.number().int().min(15).max(240).optional(),
  notes: z.string().trim().max(2000).optional(),
})

/**
 * Дата рождения: существующий день не позже сегодняшнего. Причина отказа идёт
 * в текст ошибки — «Проверьте данные пациента» не говорит, что именно не так.
 */
const birthDateSchema = z.string().superRefine((value, context) => {
  const problem = birthDateProblem(value, latestBirthDateKey())
  if (problem) context.addIssue({ code: "custom", message: `${problem}.` })
})

export const patientInputSchema = z.object({
  name: z.string().trim().min(1).max(120),
  phone: z.string().trim().min(5).max(32),
  birthDate: birthDateSchema.nullable().optional(),
  notes: z.string().trim().max(2000).nullable().optional(),
})

/** Текст ошибки проверки карточки: про дату рождения — конкретный, иначе общий. */
export function patientInputError(error: z.ZodError, fallback: string): string {
  const birthDate = error.issues.find((issue) => issue.path[0] === "birthDate")
  return birthDate?.code === "custom" ? birthDate.message : fallback
}

/** Правка карточки: любое подмножество полей, но хотя бы одно. */
export const patientPatchSchema = patientInputSchema
  .partial()
  .refine((value) => Object.keys(value).length > 0, { message: "Нечего сохранять" })
