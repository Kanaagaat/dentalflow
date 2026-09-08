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

export const availabilityRulesSchema = z.object({
  rules: z
    .array(
      z.object({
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
    )
    .length(7),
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
