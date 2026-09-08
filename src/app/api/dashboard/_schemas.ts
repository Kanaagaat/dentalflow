import { z } from "zod"

const timeRangeSchema = z.object({
  start: z.string().regex(/^\d{2}:\d{2}$/),
  end: z.string().regex(/^\d{2}:\d{2}$/),
})

export const servicePriceSchema = z.object({
  type: z.enum(["fixed", "range"]),
  amount: z.number().nonnegative().nullable(),
  minAmount: z.number().nonnegative().nullable(),
  maxAmount: z.number().nonnegative().nullable(),
  currency: z.string().min(1),
})

export const serviceReferralSchema = z.object({
  specialistName: z.string().min(1),
  phone: z.string().min(1),
  message: z.string().min(1),
})

export const serviceInputSchema = z.object({
  name: z.string().min(1),
  description: z.string(),
  agentNotes: z.string().max(2000).optional(),
  isActive: z.boolean(),
  price: servicePriceSchema,
  durationMinutes: z.number().int().min(0).max(600),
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
  reason: z.string(),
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
