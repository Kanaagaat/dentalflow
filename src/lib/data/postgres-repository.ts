import { randomUUID } from "node:crypto";
import { query, queryOne, transaction } from "@/lib/db/client";
import { assertSandbox, buildDashboard } from "@/lib/data/memory-repository";
import { formatPhone, isDialablePhone, phoneKey } from "@/lib/data/phone";
import { assertBirthDate } from "@/lib/data/birth-date";
import {
  defaultAgentSettings,
  defaultAvailability,
  defaultClinic,
} from "@/lib/data/defaults";
import type {
  AgentSettings,
  Appointment,
  AvailabilityException,
  AvailabilityRule,
  BookingDraft,
  Clinic,
  Conversation,
  DashboardSummary,
  DentalService,
  Message,
  Patient,
  ServiceReferral,
  StaffAvailabilityRule,
  StaffMember,
  StaffServiceRate,
} from "@/lib/domain-types";
import type {
  DentalRepository,
  MessageDeliveryPatch,
  NewAppointment,
  NewAvailabilityException,
  NewHistoryMessage,
  NewMessage,
  NewPatient,
  PatientPatch,
} from "@/lib/data/repository-contract";

/** Postgres отдаёт `timestamptz` объектом Date; домен везде работает с ISO-строкой. */
function iso(value: Date | string | null): string {
  if (value === null) return "";
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

function isoOrNull(value: Date | string | null): string | null {
  return value === null ? null : iso(value);
}

/** `09:00:00` → `09:00`. Домен хранит время без секунд. */
function hhmm(value: string | null): string | null {
  return value === null ? null : value.slice(0, 5);
}

interface ClinicRow {
  id: string;
  name: string;
  timezone: string;
  currency: string;
  phone: string;
  address: string;
  pricing_mode: Clinic["pricingMode"];
}

interface StaffRow {
  id: string;
  clinic_id: string;
  first_name: string;
  last_name: string;
  specialty: string;
  is_active: boolean;
  schedule_mode: StaffMember["scheduleMode"];
  created_at: Date;
}

interface StaffServiceRow {
  staff_id: string;
  service_id: string;
  price_type: StaffServiceRate["priceType"];
  price_from: number | null;
  price_to: number | null;
  duration_minutes: number | null;
}

interface StaffAvailabilityRow {
  staff_id: string;
  day_of_week: number;
  enabled: boolean;
  start_time: string;
  end_time: string;
  break_start: string | null;
  break_end: string | null;
  slot_minutes: number;
}

interface ServiceRow {
  id: string;
  clinic_id: string;
  name: string;
  aliases: string[];
  description: string;
  agent_notes: string;
  price_type: DentalService["priceType"];
  price_from: number | null;
  price_to: number | null;
  duration_minutes: number;
  is_active: boolean;
  referral: ServiceReferral | null;
}

interface AvailabilityRow {
  id: string;
  clinic_id: string;
  day_of_week: number;
  enabled: boolean;
  start_time: string;
  end_time: string;
  break_start: string | null;
  break_end: string | null;
  slot_minutes: number;
}

interface ExceptionRow {
  id: string;
  clinic_id: string;
  type: AvailabilityException["type"];
  staff_id: string | null;
  start_date: string;
  end_date: string;
  start_time: string | null;
  end_time: string | null;
  reason: string;
}

interface AppointmentRow {
  id: string;
  clinic_id: string;
  service_id: string;
  patient_name: string;
  patient_phone: string;
  starts_at: Date;
  ends_at: Date;
  status: Appointment["status"];
  source: Appointment["source"];
  staff_id: string | null;
  notes: string | null;
  reminder_sent_at: Date | null;
  rescheduled_at: Date | null;
  created_at: Date;
}

interface ConversationRow {
  id: string;
  clinic_id: string;
  patient_name: string;
  phone_masked: string;
  status: Conversation["status"];
  intent: string;
  unread_count: number;
  handoff_reason: string | null;
  booking_draft: BookingDraft | null;
  last_message_at: Date;
}

interface MessageRow {
  id: string;
  clinic_id: string;
  conversation_id: string;
  role: Message["role"];
  body: string;
  external_id: string | null;
  reply_to_external_id: string | null;
  reply_delivered_at: Date | null;
  delivery_status: Message["deliveryStatus"] | null;
  delivery_error: string | null;
  message_kind: NonNullable<Message["kind"]>;
  created_at: Date;
}

interface SettingsRow {
  clinic_id: string;
  mode: AgentSettings["mode"];
  language: AgentSettings["language"];
  tone: AgentSettings["tone"];
  greeting: string;
  emergency_text: string;
  reminders_enabled: boolean;
  reminder_lead_hours: 1 | 2;
}

function toClinic(row: ClinicRow): Clinic {
  return {
    id: row.id,
    name: row.name,
    timezone: row.timezone,
    currency: row.currency as Clinic["currency"],
    phone: row.phone,
    address: row.address,
    pricingMode: row.pricing_mode,
  };
}

function toStaffRate(row: StaffServiceRow): StaffServiceRate {
  return {
    serviceId: row.service_id,
    priceType: row.price_type,
    priceFrom: row.price_from,
    priceTo: row.price_to,
    durationMinutes: row.duration_minutes,
  };
}

function toStaffRule(row: StaffAvailabilityRow): StaffAvailabilityRule {
  return {
    dayOfWeek: row.day_of_week,
    enabled: row.enabled,
    startTime: hhmm(row.start_time) ?? "09:00",
    endTime: hhmm(row.end_time) ?? "18:00",
    breakStart: hhmm(row.break_start),
    breakEnd: hhmm(row.break_end),
    slotMinutes: row.slot_minutes,
  };
}

function toStaff(
  row: StaffRow,
  services: StaffServiceRate[],
  schedule: StaffAvailabilityRule[],
): StaffMember {
  return {
    id: row.id,
    clinicId: row.clinic_id,
    firstName: row.first_name,
    lastName: row.last_name,
    specialty: row.specialty,
    isActive: row.is_active,
    scheduleMode: row.schedule_mode,
    schedule,
    services,
    createdAt: iso(row.created_at),
  };
}

function toService(row: ServiceRow): DentalService {
  return {
    id: row.id,
    clinicId: row.clinic_id,
    name: row.name,
    aliases: row.aliases ?? [],
    description: row.description,
    agentNotes: row.agent_notes,
    priceType: row.price_type,
    priceFrom: row.price_from,
    priceTo: row.price_to,
    durationMinutes: row.duration_minutes,
    isActive: row.is_active,
    referral: row.referral,
  };
}

function toAvailability(row: AvailabilityRow): AvailabilityRule {
  return {
    id: row.id,
    clinicId: row.clinic_id,
    dayOfWeek: row.day_of_week,
    enabled: row.enabled,
    startTime: hhmm(row.start_time) ?? "09:00",
    endTime: hhmm(row.end_time) ?? "18:00",
    breakStart: hhmm(row.break_start),
    breakEnd: hhmm(row.break_end),
    slotMinutes: row.slot_minutes,
  };
}

function toException(row: ExceptionRow): AvailabilityException {
  return {
    id: row.id,
    clinicId: row.clinic_id,
    type: row.type,
    staffId: row.staff_id,
    startDate: row.start_date,
    endDate: row.end_date,
    startTime: hhmm(row.start_time),
    endTime: hhmm(row.end_time),
    reason: row.reason,
  };
}

function toAppointment(row: AppointmentRow): Appointment {
  return {
    id: row.id,
    clinicId: row.clinic_id,
    serviceId: row.service_id,
    patientName: row.patient_name,
    patientPhone: row.patient_phone,
    startsAt: iso(row.starts_at),
    endsAt: iso(row.ends_at),
    status: row.status,
    source: row.source,
    staffId: row.staff_id,
    notes: row.notes,
    reminderSentAt: isoOrNull(row.reminder_sent_at),
    rescheduledAt: isoOrNull(row.rescheduled_at),
    createdAt: iso(row.created_at),
  };
}

function toMessage(row: MessageRow): Message {
  const message: Message = {
    id: row.id,
    clinicId: row.clinic_id,
    conversationId: row.conversation_id,
    role: row.role,
    body: row.body,
    createdAt: iso(row.created_at),
  };
  // Необязательные поля не выставляются в undefined явно: домен отличает
  // «поля нет» от «поле пустое», и тесты сравнивают объекты целиком.
  if (row.external_id) message.externalId = row.external_id;
  if (row.reply_to_external_id) message.replyToExternalId = row.reply_to_external_id;
  if (row.reply_delivered_at) message.replyDeliveredAt = iso(row.reply_delivered_at);
  if (row.delivery_status) message.deliveryStatus = row.delivery_status;
  if (row.delivery_error !== null) message.deliveryError = row.delivery_error;
  if (row.message_kind === "reminder") message.kind = "reminder";
  return message;
}

function toConversation(row: ConversationRow, messages: Message[]): Conversation {
  return {
    id: row.id,
    clinicId: row.clinic_id,
    patientName: row.patient_name,
    phoneMasked: row.phone_masked,
    status: row.status,
    intent: row.intent,
    unreadCount: row.unread_count,
    lastMessageAt: iso(row.last_message_at),
    handoffReason: row.handoff_reason,
    messages,
    bookingDraft: row.booking_draft,
  };
}

function toSettings(row: SettingsRow): AgentSettings {
  return {
    clinicId: row.clinic_id,
    mode: row.mode,
    language: row.language,
    tone: row.tone,
    greeting: row.greeting,
    emergencyText: row.emergency_text,
    remindersEnabled: row.reminders_enabled,
    reminderLeadHours: row.reminder_lead_hours,
  };
}

const SERVICE_COLUMNS = `id, clinic_id, name, aliases, description, agent_notes,
  price_type, price_from, price_to, duration_minutes, is_active, referral`;

const AVAILABILITY_COLUMNS = `id, clinic_id, day_of_week, enabled,
  start_time::text as start_time, end_time::text as end_time,
  break_start::text as break_start, break_end::text as break_end, slot_minutes`;

const EXCEPTION_COLUMNS = `id, clinic_id, type, staff_id,
  start_date::text as start_date, end_date::text as end_date,
  start_time::text as start_time, end_time::text as end_time, reason`;

interface PatientRow {
  id: string;
  clinic_id: string;
  name: string;
  phone: string;
  phone_key: string;
  birth_date: Date | string | null;
  notes: string | null;
  source: Patient["source"];
  created_at: Date | string;
  updated_at: Date | string;
}

const PATIENT_COLUMNS = `id, clinic_id, name, phone, phone_key, birth_date, notes,
  source, created_at, updated_at`;

/**
 * Чтение картотеки, переживающее отсутствие таблицы.
 *
 * Выкатка кода и миграция базы — два разных действия, и между ними есть
 * промежуток. Раздел «Пациенты» в этом промежутке не обязан падать: список и
 * так собирается объединением, и без сохранённых карточек он просто показывает
 * людей из записей и диалогов. Глушится ровно один код ошибки — всё остальное
 * пробрасывается.
 */
async function fromDirectory<T>(run: () => Promise<T>, fallback: T): Promise<T> {
  try {
    return await run();
  } catch (error) {
    if ((error as { code?: string })?.code !== UNDEFINED_TABLE) throw error;
    console.warn(
      "[patients] таблицы patients нет — картотека собирается из записей и диалогов. " +
        "Примените схему: npm run db:migrate",
    );
    return fallback;
  }
}

/** Запись в картотеку без таблицы невозможна — и об этом надо сказать словами. */
function directoryWriteError(error: unknown): Error {
  if ((error as { code?: string })?.code === UNDEFINED_TABLE) {
    return new Error(
      "Картотека ещё не создана в базе. Примените схему: npm run db:migrate",
    );
  }
  return error as Error;
}

/**
 * Как номер с этим ключом мог быть записан цифрами: `7…`, `8…` или без кода
 * страны. Грубый фильтр для запроса — точное совпадение проверяет `phoneKey`.
 */
function rawPhoneVariants(key: string): string[] {
  return [...new Set([key, `8${key.slice(1)}`, key.slice(1)])];
}

function toPatient(row: PatientRow): Patient {
  return {
    id: row.id,
    clinicId: row.clinic_id,
    name: row.name,
    phone: row.phone,
    phoneKey: row.phone_key,
    // `date` приходит объектом Date в часовом поясе сервера: брать ISO целиком
    // нельзя — у даты рождения нет времени, и сдвиг превратил бы её в соседний
    // день.
    birthDate: row.birth_date === null ? null : iso(row.birth_date).slice(0, 10),
    notes: row.notes,
    source: row.source,
    createdAt: iso(row.created_at),
    updatedAt: iso(row.updated_at),
  };
}

const APPOINTMENT_COLUMNS = `id, clinic_id, service_id, patient_name, patient_phone,
  starts_at, ends_at, status, source, staff_id, notes, reminder_sent_at, rescheduled_at, created_at`;

const STAFF_COLUMNS = `id, clinic_id, first_name, last_name, specialty, is_active,
  schedule_mode, created_at`;

const STAFF_AVAILABILITY_COLUMNS = `staff_id, day_of_week, enabled,
  start_time::text as start_time, end_time::text as end_time,
  break_start::text as break_start, break_end::text as break_end, slot_minutes`;

const CONVERSATION_COLUMNS = `id, clinic_id, patient_name, phone_masked, status,
  intent, unread_count, handoff_reason, booking_draft, last_message_at`;

const MESSAGE_COLUMNS = `id, clinic_id, conversation_id, role, body, external_id,
  reply_to_external_id, reply_delivered_at, delivery_status, delivery_error,
  message_kind, created_at`;

/** Код нарушения исключающего ограничения в Postgres. */
const EXCLUSION_VIOLATION = "23P01";
const UNIQUE_VIOLATION = "23505";
/** Код Postgres для «таблицы не существует». */
const UNDEFINED_TABLE = "42P01";

export class PostgresDentalRepository implements DentalRepository {
  async getClinic(clinicId: string): Promise<Clinic> {
    const row = await queryOne<ClinicRow>(
      `select id, name, timezone, currency, phone, address, pricing_mode
         from clinics where id = $1`,
      [clinicId],
    );
    if (!row) throw new Error("Клиника не найдена");
    return toClinic(row);
  }

  async updateClinic(clinicId: string, patch: Partial<Clinic>): Promise<Clinic> {
    const current = await this.getClinic(clinicId);
    const next = { ...current, ...patch, id: clinicId };
    const row = await queryOne<ClinicRow>(
      `update clinics set name = $2, timezone = $3, currency = $4, phone = $5,
              address = $6, pricing_mode = $7
        where id = $1
        returning id, name, timezone, currency, phone, address, pricing_mode`,
      [
        clinicId,
        next.name,
        next.timezone,
        next.currency,
        next.phone,
        next.address,
        next.pricingMode,
      ],
    );
    if (!row) throw new Error("Клиника не найдена");
    return toClinic(row);
  }

  async listServices(clinicId: string): Promise<DentalService[]> {
    const rows = await query<ServiceRow>(
      `select ${SERVICE_COLUMNS} from services where clinic_id = $1 order by name`,
      [clinicId],
    );
    return rows.map(toService);
  }

  async updateService(
    clinicId: string,
    serviceId: string,
    patch: Partial<DentalService>,
  ): Promise<DentalService> {
    const existing = (await this.listServices(clinicId)).find(
      (item) => item.id === serviceId,
    );
    if (!existing) throw new Error("Услуга не найдена");
    return this.upsertService(clinicId, {
      ...existing,
      ...patch,
      id: serviceId,
      clinicId,
    });
  }

  async upsertService(
    clinicId: string,
    service: DentalService,
  ): Promise<DentalService> {
    const row = await queryOne<ServiceRow>(
      `insert into services (id, clinic_id, name, aliases, description, agent_notes,
                             price_type, price_from, price_to, duration_minutes,
                             is_active, referral)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
       on conflict (id) do update set
         name = excluded.name,
         aliases = excluded.aliases,
         description = excluded.description,
         agent_notes = excluded.agent_notes,
         price_type = excluded.price_type,
         price_from = excluded.price_from,
         price_to = excluded.price_to,
         duration_minutes = excluded.duration_minutes,
         is_active = excluded.is_active,
         referral = excluded.referral,
         updated_at = now()
       where services.clinic_id = $2
       returning ${SERVICE_COLUMNS}`,
      [
        service.id,
        clinicId,
        service.name,
        service.aliases ?? [],
        service.description ?? "",
        service.agentNotes ?? "",
        service.priceType,
        service.priceFrom,
        service.priceTo,
        service.durationMinutes,
        service.isActive,
        service.referral ? JSON.stringify(service.referral) : null,
      ],
    );
    if (!row) throw new Error("Услуга принадлежит другой клинике");
    return toService(row);
  }

  /**
   * Сотрудники вместе с услугами и расписанием.
   *
   * Три запроса на весь список, а не по два на каждого врача: страница настроек
   * и подбор слотов читают сотрудников целиком, и запрос внутри цикла превратил
   * бы клинику из десяти врачей в двадцать один поход в базу.
   */
  async listStaff(clinicId: string): Promise<StaffMember[]> {
    const rows = await query<StaffRow>(
      `select ${STAFF_COLUMNS} from staff
        where clinic_id = $1 order by last_name, first_name`,
      [clinicId],
    );
    if (rows.length === 0) return [];

    const ids = rows.map((row) => row.id);
    const [rateRows, ruleRows] = await Promise.all([
      query<StaffServiceRow>(
        `select staff_id, service_id, price_type, price_from, price_to, duration_minutes
           from staff_services
          where clinic_id = $1 and staff_id = any($2::text[])`,
        [clinicId, ids],
      ),
      query<StaffAvailabilityRow>(
        `select ${STAFF_AVAILABILITY_COLUMNS} from staff_availability_rules
          where staff_id = any($1::text[]) order by day_of_week`,
        [ids],
      ),
    ]);

    const rates = new Map<string, StaffServiceRate[]>();
    for (const row of rateRows) {
      const list = rates.get(row.staff_id) ?? [];
      list.push(toStaffRate(row));
      rates.set(row.staff_id, list);
    }
    const rules = new Map<string, StaffAvailabilityRule[]>();
    for (const row of ruleRows) {
      const list = rules.get(row.staff_id) ?? [];
      list.push(toStaffRule(row));
      rules.set(row.staff_id, list);
    }

    return rows.map((row) =>
      toStaff(row, rates.get(row.id) ?? [], rules.get(row.id) ?? []),
    );
  }

  async getStaff(clinicId: string, staffId: string): Promise<StaffMember | null> {
    return (
      (await this.listStaff(clinicId)).find((item) => item.id === staffId) ?? null
    );
  }

  async upsertStaff(clinicId: string, staff: StaffMember): Promise<StaffMember> {
    await transaction(async (client) => {
      const saved = await client.query<{ id: string }>(
        `insert into staff (id, clinic_id, first_name, last_name, specialty,
                            is_active, schedule_mode)
         values ($1, $2, $3, $4, $5, $6, $7)
         on conflict (id) do update set
           first_name = excluded.first_name,
           last_name = excluded.last_name,
           specialty = excluded.specialty,
           is_active = excluded.is_active,
           schedule_mode = excluded.schedule_mode,
           updated_at = now()
         where staff.clinic_id = $2
         returning id`,
        [
          staff.id,
          clinicId,
          staff.firstName,
          staff.lastName,
          staff.specialty,
          staff.isActive,
          staff.scheduleMode,
        ],
      );
      if (saved.rowCount === 0) {
        throw new Error("Сотрудник принадлежит другой клинике");
      }

      // Услуги и расписание заменяются целиком: снятая галочка услуги должна
      // исчезнуть, а слияние оставило бы её в базе навсегда.
      await client.query(
        `delete from staff_services where clinic_id = $1 and staff_id = $2`,
        [clinicId, staff.id],
      );
      for (const rate of staff.services) {
        await client.query(
          `insert into staff_services (clinic_id, staff_id, service_id, price_type,
                                       price_from, price_to, duration_minutes)
           select $7, $1, $2, $3, $4, $5, $6
            where exists (select 1 from services where id = $2 and clinic_id = $7)`,
          [
            staff.id,
            rate.serviceId,
            rate.priceType,
            rate.priceFrom,
            rate.priceTo,
            rate.durationMinutes,
            clinicId,
          ],
        );
      }

      await client.query(`delete from staff_availability_rules where staff_id = $1`, [
        staff.id,
      ]);
      for (const rule of staff.schedule) {
        await client.query(
          `insert into staff_availability_rules (staff_id, day_of_week, enabled,
                                                 start_time, end_time, break_start,
                                                 break_end, slot_minutes)
           values ($1, $2, $3, $4, $5, $6, $7, $8)`,
          [
            staff.id,
            rule.dayOfWeek,
            rule.enabled,
            rule.startTime,
            rule.endTime,
            rule.breakStart,
            rule.breakEnd,
            rule.slotMinutes,
          ],
        );
      }
    });

    const saved = await this.getStaff(clinicId, staff.id);
    if (!saved) throw new Error("Не удалось сохранить сотрудника");
    return saved;
  }

  async deleteStaff(clinicId: string, staffId: string): Promise<boolean> {
    // Записи на приём переживают удаление сотрудника: `on delete set null` у
    // внешнего ключа оставляет их в календаре — пациент о них уже знает.
    const rows = await query<{ id: string }>(
      `delete from staff where clinic_id = $1 and id = $2 returning id`,
      [clinicId, staffId],
    );
    return rows.length > 0;
  }

  async listAvailability(clinicId: string): Promise<AvailabilityRule[]> {
    const rows = await query<AvailabilityRow>(
      `select ${AVAILABILITY_COLUMNS} from availability_rules
        where clinic_id = $1 order by day_of_week`,
      [clinicId],
    );
    return rows.map(toAvailability);
  }

  async updateAvailability(
    clinicId: string,
    ruleId: string,
    patch: Partial<AvailabilityRule>,
  ): Promise<AvailabilityRule> {
    const existing = (await this.listAvailability(clinicId)).find(
      (item) => item.id === ruleId,
    );
    if (!existing) throw new Error("Интервал не найден");
    return this.upsertAvailabilityByDay(clinicId, {
      ...existing,
      ...patch,
      id: ruleId,
      clinicId,
    });
  }

  async upsertAvailabilityByDay(
    clinicId: string,
    rule: AvailabilityRule,
  ): Promise<AvailabilityRule> {
    const row = await queryOne<AvailabilityRow>(
      `insert into availability_rules (id, clinic_id, day_of_week, enabled,
                                       start_time, end_time, break_start, break_end,
                                       slot_minutes)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9)
       on conflict (clinic_id, day_of_week) do update set
         enabled = excluded.enabled,
         start_time = excluded.start_time,
         end_time = excluded.end_time,
         break_start = excluded.break_start,
         break_end = excluded.break_end,
         slot_minutes = excluded.slot_minutes
       returning ${AVAILABILITY_COLUMNS}`,
      [
        rule.id,
        clinicId,
        rule.dayOfWeek,
        rule.enabled,
        rule.startTime,
        rule.endTime,
        rule.breakStart,
        rule.breakEnd,
        rule.slotMinutes,
      ],
    );
    if (!row) throw new Error("Не удалось сохранить интервал");
    return toAvailability(row);
  }

  async listAvailabilityExceptions(
    clinicId: string,
  ): Promise<AvailabilityException[]> {
    const rows = await query<ExceptionRow>(
      `select ${EXCEPTION_COLUMNS} from availability_exceptions
        where clinic_id = $1 order by start_date`,
      [clinicId],
    );
    return rows.map(toException);
  }

  async addAvailabilityException(
    clinicId: string,
    input: NewAvailabilityException,
  ): Promise<AvailabilityException> {
    if (input.startDate > input.endDate) {
      throw new Error("Дата начала должна быть раньше даты окончания");
    }
    return this.upsertAvailabilityException(clinicId, {
      ...input,
      id: randomUUID(),
      clinicId,
    });
  }

  async upsertAvailabilityException(
    clinicId: string,
    exception: AvailabilityException,
  ): Promise<AvailabilityException> {
    const row = await queryOne<ExceptionRow>(
      `insert into availability_exceptions (id, clinic_id, type, staff_id, start_date, end_date,
                                            start_time, end_time, reason)
       values ($1, $2, $3, $9, $4, $5, $6, $7, $8)
       on conflict (id) do update set
         type = excluded.type,
         staff_id = excluded.staff_id,
         start_date = excluded.start_date,
         end_date = excluded.end_date,
         start_time = excluded.start_time,
         end_time = excluded.end_time,
         reason = excluded.reason
       where availability_exceptions.clinic_id = $2
       returning ${EXCEPTION_COLUMNS}`,
      [
        exception.id,
        clinicId,
        exception.type,
        exception.startDate,
        exception.endDate,
        exception.startTime ?? null,
        exception.endTime ?? null,
        exception.reason ?? "",
        exception.staffId ?? null,
      ],
    );
    if (!row) throw new Error("Исключение принадлежит другой клинике");
    return toException(row);
  }

  async deleteAvailabilityException(clinicId: string, id: string): Promise<boolean> {
    const rows = await query<{ id: string }>(
      `delete from availability_exceptions where clinic_id = $1 and id = $2 returning id`,
      [clinicId, id],
    );
    return rows.length > 0;
  }

  async listAppointments(clinicId: string): Promise<Appointment[]> {
    const rows = await query<AppointmentRow>(
      `select ${APPOINTMENT_COLUMNS}
         from appointments where clinic_id = $1 order by starts_at`,
      [clinicId],
    );
    return rows.map(toAppointment);
  }

  async createAppointment(
    clinicId: string,
    input: NewAppointment,
  ): Promise<Appointment> {
    try {
      const row = await queryOne<AppointmentRow>(
        `insert into appointments (id, clinic_id, service_id, patient_name,
                                   patient_phone, starts_at, ends_at, status, source,
                                   staff_id, notes, reminder_sent_at)
         values ($1, $2, $3, $4, $5, $6, $7, 'confirmed', $8, $9, $10, $11)
         returning ${APPOINTMENT_COLUMNS}`,
        [
          randomUUID(),
          clinicId,
          input.serviceId,
          input.patientName,
          input.patientPhone,
          input.startsAt,
          input.endsAt,
          input.source,
          input.staffId ?? null,
          input.notes ?? null,
          input.reminderSentAt ?? null,
        ],
      );
      if (!row) throw new Error("Не удалось создать запись");
      return toAppointment(row);
    } catch (error) {
      // Пересечение ловит ограничение базы, а не проверка приложения: вебхук и
      // админка пишут параллельно, и «сначала select, потом insert» между ними
      // оставляет окно на двойную запись.
      if (
        error instanceof Error &&
        (error as { code?: string }).code === EXCLUSION_VIOLATION
      ) {
        throw new Error("Это время уже занято");
      }
      throw error;
    }
  }

  async updateAppointment(
    clinicId: string,
    appointmentId: string,
    patch: Pick<
      Partial<Appointment>,
      | "notes"
      | "status"
      | "startsAt"
      | "endsAt"
      | "staffId"
      | "reminderSentAt"
      | "rescheduledAt"
    >,
  ): Promise<Appointment> {
    // Отличать «поле не передали» от «передали null» обязательно: через
    // coalesce администратор не смог бы стереть заметку к записи, и поведение
    // разошлось бы с in-memory реализацией того же контракта.
    const setNotes = "notes" in patch;
    const setStatus = "status" in patch && patch.status !== undefined;
    const setStartsAt = "startsAt" in patch && patch.startsAt !== undefined;
    const setEndsAt = "endsAt" in patch && patch.endsAt !== undefined;
    const setStaffId = "staffId" in patch;
    const setReminder = "reminderSentAt" in patch;
    const setRescheduled = "rescheduledAt" in patch;

    try {
      const row = await queryOne<AppointmentRow>(
        `update appointments
            set notes            = case when $4 then $3 else notes end,
                status           = case when $6 then $5 else status end,
                starts_at        = case when $8 then $7::timestamptz else starts_at end,
                ends_at          = case when $10 then $9::timestamptz else ends_at end,
                staff_id         = case when $12 then $11 else staff_id end,
                reminder_sent_at = case when $14 then $13::timestamptz else reminder_sent_at end,
                rescheduled_at   = case when $16 then $15::timestamptz else rescheduled_at end
          where clinic_id = $1 and id = $2
          returning ${APPOINTMENT_COLUMNS}`,
        [
          clinicId,
          appointmentId,
          patch.notes ?? null,
          setNotes,
          patch.status ?? null,
          setStatus,
          patch.startsAt ?? null,
          setStartsAt,
          patch.endsAt ?? null,
          setEndsAt,
          patch.staffId ?? null,
          setStaffId,
          patch.reminderSentAt ?? null,
          setReminder,
          patch.rescheduledAt ?? null,
          setRescheduled,
        ],
      );
      if (!row) throw new Error("Запись не найдена");
      return toAppointment(row);
    } catch (error) {
      // Перенос на занятое время ловит то же исключающее ограничение, что и
      // создание записи. Своё прежнее время строке не мешает: ограничение
      // сравнивает её с другими строками, а не с собой.
      if (
        error instanceof Error &&
        (error as { code?: string }).code === EXCLUSION_VIOLATION
      ) {
        throw new Error("Это время уже занято");
      }
      throw error;
    }
  }

  async markReminderSent(
    clinicId: string,
    appointmentId: string,
    sentAt: string,
  ): Promise<Appointment> {
    const row = await queryOne<AppointmentRow>(
      `update appointments set reminder_sent_at = $3
        where clinic_id = $1 and id = $2
        returning ${APPOINTMENT_COLUMNS}`,
      [clinicId, appointmentId, sentAt],
    );
    if (!row) throw new Error("Запись не найдена");
    return toAppointment(row);
  }

  private async messagesFor(
    clinicId: string,
    conversationIds: string[],
  ): Promise<Map<string, Message[]>> {
    const grouped = new Map<string, Message[]>();
    if (conversationIds.length === 0) return grouped;

    const rows = await query<MessageRow>(
      `select ${MESSAGE_COLUMNS} from messages
        where clinic_id = $1 and conversation_id = any($2::text[])
        order by created_at, id`,
      [clinicId, conversationIds],
    );

    for (const row of rows) {
      const list = grouped.get(row.conversation_id) ?? [];
      list.push(toMessage(row));
      grouped.set(row.conversation_id, list);
    }
    return grouped;
  }

  async listPatients(clinicId: string): Promise<Patient[]> {
    return fromDirectory(async () => {
      const rows = await query<PatientRow>(
        `select ${PATIENT_COLUMNS} from patients where clinic_id = $1 order by name`,
        [clinicId],
      );
      return rows.map(toPatient);
    }, []);
  }

  async getPatient(clinicId: string, patientId: string): Promise<Patient | null> {
    return fromDirectory(async () => {
      const row = await queryOne<PatientRow>(
        `select ${PATIENT_COLUMNS} from patients where clinic_id = $1 and id = $2`,
        [clinicId, patientId],
      );
      return row ? toPatient(row) : null;
    }, null);
  }

  async findPatientByPhone(clinicId: string, phone: string): Promise<Patient | null> {
    const key = phoneKey(phone);
    if (!key) return null;
    return fromDirectory(async () => {
      const row = await queryOne<PatientRow>(
        `select ${PATIENT_COLUMNS} from patients where clinic_id = $1 and phone_key = $2`,
        [clinicId, key],
      );
      return row ? toPatient(row) : null;
    }, null);
  }

  async createPatient(
    clinicId: string,
    input: NewPatient,
    source: Patient["source"] = "manual",
  ): Promise<Patient> {
    if (!isDialablePhone(input.phone)) {
      throw new Error("Номер телефона выглядит неполным");
    }
    if (input.birthDate) assertBirthDate(input.birthDate);
    try {
      const row = await queryOne<PatientRow>(
        `insert into patients (id, clinic_id, name, phone, phone_key, birth_date,
                               notes, source)
         values ($1, $2, $3, $4, $5, $6, $7, $8)
         returning ${PATIENT_COLUMNS}`,
        [
          randomUUID(),
          clinicId,
          input.name.trim(),
          formatPhone(input.phone),
          phoneKey(input.phone),
          input.birthDate ?? null,
          input.notes ?? null,
          source,
        ],
      );
      if (!row) throw new Error("Не удалось добавить пациента");
      return toPatient(row);
    } catch (error) {
      // Повтор номера ловит ограничение базы, а не проверка приложения: админка
      // и вебхук пишут параллельно, и «сначала select, потом insert» между ними
      // оставляет окно на две карточки одного человека.
      if (error instanceof Error && (error as { code?: string }).code === UNIQUE_VIOLATION) {
        throw new Error("Пациент с таким номером уже есть");
      }
      throw directoryWriteError(error);
    }
  }

  async updatePatient(
    clinicId: string,
    patientId: string,
    patch: PatientPatch,
  ): Promise<Patient> {
    if (patch.name !== undefined && !patch.name.trim()) {
      throw new Error("Имя не может быть пустым");
    }
    if (patch.phone !== undefined && !isDialablePhone(patch.phone)) {
      throw new Error("Номер телефона выглядит неполным");
    }
    if (patch.birthDate) assertBirthDate(patch.birthDate);
    try {
      return await transaction(async (client) => {
        const current = await client.query<{ phone_key: string }>(
          `select phone_key from patients where clinic_id = $1 and id = $2 for update`,
          [clinicId, patientId],
        );
        const previousKey = current.rows[0]?.phone_key;
        if (previousKey === undefined) throw new Error("Пациент не найден");

        const updated = await client.query<PatientRow>(
          `update patients set
             name       = coalesce($3, name),
             phone      = coalesce($4, phone),
             phone_key  = coalesce($5, phone_key),
             birth_date = case when $6::boolean then $7::date else birth_date end,
             notes      = case when $8::boolean then $9 else notes end,
             updated_at = now()
           where clinic_id = $1 and id = $2
           returning ${PATIENT_COLUMNS}`,
          [
            clinicId,
            patientId,
            patch.name === undefined ? null : patch.name.trim(),
            patch.phone === undefined ? null : formatPhone(patch.phone),
            patch.phone === undefined ? null : phoneKey(patch.phone),
            patch.birthDate !== undefined,
            patch.birthDate || null,
            patch.notes !== undefined,
            patch.notes || null,
          ],
        );
        const row = updated.rows[0];
        if (!row) throw new Error("Пациент не найден");

        // Записи связаны с карточкой номером. Исправленный номер без переноса
        // записей оставил бы историю у старого — и в списке появился бы второй
        // человек со старым телефоном и всеми приёмами. В той же транзакции:
        // карточка и её записи не должны разойтись даже на мгновение.
        if (row.phone_key !== previousKey) {
          const candidates = await client.query<{ id: string; patient_phone: string }>(
            `select id, patient_phone from appointments
              where clinic_id = $1
                and regexp_replace(patient_phone, '\\D', '', 'g') = any($2::text[])`,
            [clinicId, rawPhoneVariants(previousKey)],
          );
          const ids = candidates.rows
            .filter((item) => phoneKey(item.patient_phone) === previousKey)
            .map((item) => item.id);
          if (ids.length > 0) {
            await client.query(
              `update appointments set patient_phone = $3
                where clinic_id = $1 and id = any($2::text[])`,
              [clinicId, ids, row.phone],
            );
          }
        }
        return toPatient(row);
      });
    } catch (error) {
      if (error instanceof Error && (error as { code?: string }).code === UNIQUE_VIOLATION) {
        throw new Error("Пациент с таким номером уже есть");
      }
      throw directoryWriteError(error);
    }
  }

  async deletePatient(clinicId: string, patientId: string): Promise<boolean> {
    return fromDirectory(async () => {
      const row = await queryOne<{ id: string }>(
        `delete from patients where clinic_id = $1 and id = $2 returning id`,
        [clinicId, patientId],
      );
      return Boolean(row);
    }, false);
  }

  async listConversations(clinicId: string): Promise<Conversation[]> {
    const rows = await query<ConversationRow>(
      `select ${CONVERSATION_COLUMNS} from conversations
        where clinic_id = $1 order by last_message_at desc`,
      [clinicId],
    );
    // Сообщения берутся одним запросом на все диалоги, а не по запросу на диалог:
    // иначе список из полусотни переписок превращается в полсотни round-trip'ов
    // до базы на каждое открытие админки.
    const messages = await this.messagesFor(
      clinicId,
      rows.map((row) => row.id),
    );
    return rows.map((row) => toConversation(row, messages.get(row.id) ?? []));
  }

  async getConversation(
    clinicId: string,
    conversationId: string,
  ): Promise<Conversation | undefined> {
    const row = await queryOne<ConversationRow>(
      `select ${CONVERSATION_COLUMNS} from conversations
        where clinic_id = $1 and id = $2`,
      [clinicId, conversationId],
    );
    if (!row) return undefined;
    const messages = await this.messagesFor(clinicId, [conversationId]);
    return toConversation(row, messages.get(conversationId) ?? []);
  }

  async ensureConversation(
    clinicId: string,
    conversationId: string,
    patientName: string,
    phoneMasked: string,
  ): Promise<Conversation> {
    // `on conflict do nothing` вместо «проверить и вставить»: два сообщения от
    // одного пациента могут прийти одновременно в разные инстансы.
    await query(
      `insert into conversations (id, clinic_id, patient_name, phone_masked, status,
                                  intent, unread_count, last_message_at)
       values ($1, $2, $3, $4, 'agent_active', 'Новый запрос', 0, now())
       on conflict (clinic_id, id) do nothing`,
      [conversationId, clinicId, patientName, phoneMasked],
    );
    const conversation = await this.getConversation(clinicId, conversationId);
    if (!conversation) throw new Error("Диалог не найден");
    return conversation;
  }

  async addMessage(
    clinicId: string,
    conversationId: string,
    message: NewMessage,
  ): Promise<Message> {
    return transaction(async (client) => {
      const inserted = await client.query<MessageRow>(
        `insert into messages (id, clinic_id, conversation_id, role, body, external_id,
                               reply_to_external_id, reply_delivered_at,
                               delivery_status, delivery_error, message_kind)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
         returning ${MESSAGE_COLUMNS}`,
        [
          randomUUID(),
          clinicId,
          conversationId,
          message.role,
          message.body,
          message.externalId ?? null,
          message.replyToExternalId ?? null,
          message.replyDeliveredAt ?? null,
          message.deliveryStatus ?? null,
          message.deliveryError ?? null,
          message.kind ?? "conversation_reply",
        ],
      );

      const row = inserted.rows[0];
      if (!row) throw new Error("Не удалось сохранить сообщение");

      // Счётчик непрочитанных и время последнего сообщения двигаются в одной
      // транзакции со вставкой: иначе админка успевает показать диалог без
      // сообщения, ради которого он поднялся наверх списка.
      await client.query(
        `update conversations
            set last_message_at = $3,
                unread_count = unread_count + case when $4 then 1 else 0 end
          where clinic_id = $1 and id = $2`,
        [clinicId, conversationId, row.created_at, message.role === "patient"],
      );

      return toMessage(row);
    });
  }

  async addHistoryMessage(
    clinicId: string,
    conversationId: string,
    message: NewHistoryMessage,
  ): Promise<{ inserted: boolean }> {
    return transaction(async (client) => {
      // `on conflict` вместо предварительной проверки: Meta повторяет порцию
      // синхронизации при любой заминке, и без атомарной вставки два
      // параллельных запроса вставили бы одно и то же сообщение дважды.
      const inserted = await client.query<{ id: string }>(
        `insert into messages (id, clinic_id, conversation_id, role, body, external_id, message_kind, created_at)
         values ($1, $2, $3, $4, $5, $6, 'conversation_reply', $7)
         on conflict (clinic_id, external_id) where external_id is not null do nothing
         returning id`,
        [
          randomUUID(),
          clinicId,
          conversationId,
          message.role,
          message.body,
          message.externalId,
          message.createdAt,
        ],
      );
      if (inserted.rows.length === 0) return { inserted: false };

      // Дата — из истории, а не «сейчас»: свежая живая переписка не должна
      // уступать место в списке диалогов сообщению многомесячной давности.
      await client.query(
        `update conversations
            set last_message_at = greatest(last_message_at, $3)
          where clinic_id = $1 and id = $2`,
        [clinicId, conversationId, message.createdAt],
      );
      return { inserted: true };
    });
  }

  async getMessage(
    clinicId: string,
    conversationId: string,
    messageId: string,
  ): Promise<Message | null> {
    const row = await queryOne<MessageRow>(
      `select ${MESSAGE_COLUMNS} from messages
        where clinic_id = $1 and conversation_id = $2 and id = $3`,
      [clinicId, conversationId, messageId],
    );
    return row ? toMessage(row) : null;
  }

  async findReplyMessage(
    clinicId: string,
    externalId: string,
  ): Promise<Message | null> {
    const row = await queryOne<MessageRow>(
      `select ${MESSAGE_COLUMNS} from messages
        where clinic_id = $1 and role = 'agent' and reply_to_external_id = $2
        order by created_at desc, id desc limit 1`,
      [clinicId, externalId],
    );
    return row ? toMessage(row) : null;
  }

  async setMessageDelivery(
    clinicId: string,
    conversationId: string,
    messageId: string,
    delivery: MessageDeliveryPatch,
  ): Promise<Message | null> {
    const row = await queryOne<MessageRow>(
      `update messages set delivery_status = $4, delivery_error = $5
        where clinic_id = $1 and conversation_id = $2 and id = $3
        returning ${MESSAGE_COLUMNS}`,
      [clinicId, conversationId, messageId, delivery.status, delivery.error ?? null],
    );
    return row ? toMessage(row) : null;
  }

  async hasExternalMessage(clinicId: string, externalId: string): Promise<boolean> {
    const row = await queryOne<{ id: string }>(
      `select id from messages where clinic_id = $1 and external_id = $2 limit 1`,
      [clinicId, externalId],
    );
    return row !== null;
  }

  async hasDeliveredExternalReply(
    clinicId: string,
    externalId: string,
  ): Promise<boolean> {
    const row = await queryOne<{ id: string }>(
      `select id from messages
        where clinic_id = $1 and external_id = $2 and reply_delivered_at is not null
        limit 1`,
      [clinicId, externalId],
    );
    return row !== null;
  }

  async markExternalReplyDelivered(
    clinicId: string,
    externalId: string,
    deliveredAt = new Date().toISOString(),
  ): Promise<boolean> {
    const rows = await query<{ id: string }>(
      `update messages set reply_delivered_at = $3
        where clinic_id = $1 and external_id = $2
        returning id`,
      [clinicId, externalId, deliveredAt],
    );
    return rows.length > 0;
  }

  private async setConversationStatus(
    clinicId: string,
    conversationId: string,
    fields: {
      status: Conversation["status"];
      handoffReason?: string | null;
      resetUnread?: boolean;
    },
  ): Promise<Conversation> {
    const rows = await query<{ id: string }>(
      `update conversations
          set status = $3,
              handoff_reason = $4,
              unread_count = case when $5 then 0 else unread_count end
        where clinic_id = $1 and id = $2
        returning id`,
      [
        clinicId,
        conversationId,
        fields.status,
        fields.handoffReason ?? null,
        fields.resetUnread ?? false,
      ],
    );
    if (rows.length === 0) throw new Error("Диалог не найден");

    const conversation = await this.getConversation(clinicId, conversationId);
    if (!conversation) throw new Error("Диалог не найден");
    return conversation;
  }

  async markHandoff(clinicId: string, conversationId: string, reason: string) {
    // Диалог, который уже ведёт сотрудник, в очередь ожидания не возвращается:
    // иначе любая передача «на всякий случай» отнимала бы его у человека,
    // который прямо сейчас отвечает. Причина при этом обновляется — её видно
    // в карточке диалога.
    const rows = await query<{ id: string }>(
      `update conversations
          set status = case when status = 'human_active' then status else 'waiting_human' end,
              handoff_reason = $3
        where clinic_id = $1 and id = $2
        returning id`,
      [clinicId, conversationId, reason],
    );
    if (rows.length === 0) throw new Error("Диалог не найден");
  }

  async takeConversation(clinicId: string, conversationId: string) {
    return this.setConversationStatus(clinicId, conversationId, {
      status: "human_active",
      handoffReason: null,
      resetUnread: true,
    });
  }

  async releaseConversation(clinicId: string, conversationId: string) {
    return this.setConversationStatus(clinicId, conversationId, {
      status: "agent_active",
      handoffReason: null,
    });
  }

  async releaseStaleHandoffs(): Promise<{ clinicId: string; conversationId: string }[]> {
    const rows = await query<{ clinic_id: string; id: string }>(
      `update conversations
          set status = 'agent_active',
              handoff_reason = null
        where status in ('human_active', 'waiting_human')
        returning clinic_id, id`,
    );
    return rows.map((row) => ({ clinicId: row.clinic_id, conversationId: row.id }));
  }

  async updateConversationIntent(
    clinicId: string,
    conversationId: string,
    intent: string,
  ): Promise<void> {
    await query(
      `update conversations set intent = $3 where clinic_id = $1 and id = $2`,
      [clinicId, conversationId, intent],
    );
  }

  async setBookingDraft(
    clinicId: string,
    conversationId: string,
    draft: Omit<BookingDraft, "updatedAt">,
  ): Promise<BookingDraft> {
    const created: BookingDraft = {
      ...draft,
      offeredSlots: draft.offeredSlots.map((slot) => ({ ...slot })),
      updatedAt: new Date().toISOString(),
    };
    const rows = await query<{ id: string }>(
      `update conversations set booking_draft = $3
        where clinic_id = $1 and id = $2 returning id`,
      [clinicId, conversationId, JSON.stringify(created)],
    );
    if (rows.length === 0) throw new Error("Диалог не найден");
    return created;
  }

  async clearBookingDraft(clinicId: string, conversationId: string): Promise<void> {
    await query(
      `update conversations set booking_draft = null where clinic_id = $1 and id = $2`,
      [clinicId, conversationId],
    );
  }

  async getAgentSettings(clinicId: string): Promise<AgentSettings> {
    const row = await queryOne<SettingsRow>(
      `select clinic_id, mode, language, tone, greeting, emergency_text,
              reminders_enabled, reminder_lead_hours
         from clinic_settings where clinic_id = $1`,
      [clinicId],
    );
    if (!row) throw new Error("Настройки не найдены");
    return toSettings(row);
  }

  async updateAgentSettings(
    clinicId: string,
    patch: Partial<AgentSettings>,
  ): Promise<AgentSettings> {
    const current = await this.getAgentSettings(clinicId);
    const next = { ...current, ...patch, clinicId };
    const row = await queryOne<SettingsRow>(
      `update clinic_settings
          set mode = $2, language = $3, tone = $4, greeting = $5,
              emergency_text = $6, reminders_enabled = $7, reminder_lead_hours = $8,
              updated_at = now()
        where clinic_id = $1
        returning clinic_id, mode, language, tone, greeting, emergency_text,
                  reminders_enabled, reminder_lead_hours`,
      [
        clinicId,
        next.mode,
        next.language,
        next.tone,
        next.greeting,
        next.emergencyText,
        next.remindersEnabled,
        next.reminderLeadHours,
      ],
    );
    if (!row) throw new Error("Настройки не найдены");
    return toSettings(row);
  }

  async resetSandbox(
    clinicId: string,
    clinic: Clinic,
    settings: AgentSettings,
    options: { clearActivity: boolean },
  ): Promise<void> {
    assertSandbox(clinicId, clinic.id);
    await transaction(async (client) => {
      // Две вкладки с открытой страницей проверки готовят песочницу
      // одновременно. Блокировка выстраивает их в очередь, иначе один вызов
      // удаляет справочные строки, пока другой их вставляет.
      await client.query(`select pg_advisory_xact_lock(hashtext($1))`, [clinicId]);

      await client.query(
        `insert into clinics (id, name, timezone, currency, phone, address, pricing_mode)
         values ($1, $2, $3, $4, $5, $6, $7)
         on conflict (id) do update set
           name = excluded.name,
           timezone = excluded.timezone,
           currency = excluded.currency,
           phone = excluded.phone,
           address = excluded.address,
           pricing_mode = excluded.pricing_mode`,
        [
          clinicId,
          clinic.name,
          clinic.timezone,
          clinic.currency,
          clinic.phone,
          clinic.address,
          // Режим ценообразования копируется вместе с клиникой: без него
          // проверка агента называла бы общие цены там, где у врачей свои.
          clinic.pricingMode,
        ],
      );

      await client.query(
        `insert into clinic_settings (clinic_id, mode, language, tone, greeting,
                                      emergency_text, reminders_enabled,
                                      reminder_lead_hours)
         values ($1, $2, $3, $4, $5, $6, $7, $8)
         on conflict (clinic_id) do update set
           mode = excluded.mode,
           language = excluded.language,
           tone = excluded.tone,
           greeting = excluded.greeting,
           emergency_text = excluded.emergency_text,
           reminders_enabled = excluded.reminders_enabled,
           reminder_lead_hours = excluded.reminder_lead_hours,
           updated_at = now()`,
        [
          clinicId,
          settings.mode,
          settings.language,
          settings.tone,
          settings.greeting,
          settings.emergencyText,
          // Напоминания в песочнице выключены: планировщик ходит по рабочей
          // клинике, а тестовому пациенту слать нечего.
          false,
          settings.reminderLeadHours,
        ],
      );

      // При полном сбросе сначала удаляем активность: запись ссылается на услугу
      // внешним ключом и не даст удалить каталог в обратном порядке.
      if (options.clearActivity) {
        // Сообщения уходят каскадом вместе с диалогами.
        await client.query(`delete from conversations where clinic_id = $1`, [clinicId]);
        await client.query(`delete from appointments where clinic_id = $1`, [clinicId]);
      }

      // Справочные данные всегда перезаписываются копией из рабочей клиники.
      // Сотрудники удаляются перед услугами: их услуги и расписание уходят
      // каскадом, а сохранённые записи остаются с пустым staff_id.
      await client.query(`delete from staff where clinic_id = $1`, [clinicId]);
      if (options.clearActivity) {
        await client.query(`delete from services where clinic_id = $1`, [clinicId]);
      } else {
        // При обычном открытии страницы тестовые записи сохраняются. Старую
        // услугу, на которую уже записывались, нельзя удалить из-за внешнего
        // ключа: выключаем весь прежний каталог, удаляем только неиспользуемое,
        // а prepareAgentSandbox следом вернёт актуальные услуги как активные.
        await client.query(`update services set is_active = false where clinic_id = $1`, [
          clinicId,
        ]);
        await client.query(
          `delete from services as service
           where service.clinic_id = $1
             and not exists (
               select 1 from appointments as appointment
               where appointment.clinic_id = $1
                 and appointment.service_id = service.id
             )`,
          [clinicId],
        );
      }
      await client.query(`delete from availability_rules where clinic_id = $1`, [
        clinicId,
      ]);
      await client.query(`delete from availability_exceptions where clinic_id = $1`, [
        clinicId,
      ]);
    });
  }

  async getDashboard(clinicId: string): Promise<DashboardSummary> {
    const [
      clinic,
      conversations,
      appointments,
      services,
      staff,
      availability,
      settings,
    ] = await Promise.all([
      this.getClinic(clinicId),
      this.listConversations(clinicId),
      this.listAppointments(clinicId),
      this.listServices(clinicId),
      this.listStaff(clinicId),
      this.listAvailability(clinicId),
      this.getAgentSettings(clinicId),
    ]);
    return buildDashboard(
      clinic,
      conversations,
      appointments,
      services,
      staff,
      availability,
      settings,
    );
  }
}

/**
 * Создаёт клинику, график и настройки, если их ещё нет.
 * Идемпотентно: повторный запуск ничего не перезаписывает.
 */
export async function bootstrapClinic(clinicId: string): Promise<void> {
  const clinic = defaultClinic();
  await query(
    `insert into clinics (id, name, timezone, currency, phone, address, pricing_mode)
     values ($1, $2, $3, $4, $5, $6, $7)
     on conflict (id) do nothing`,
    [
      clinicId,
      clinic.name,
      clinic.timezone,
      clinic.currency,
      clinic.phone,
      clinic.address,
      clinic.pricingMode,
    ],
  );

  const settings = defaultAgentSettings();
  await query(
    `insert into clinic_settings (clinic_id, mode, language, tone, greeting,
                                  emergency_text, reminders_enabled, reminder_lead_hours)
     values ($1, $2, $3, $4, $5, $6, $7, $8)
     on conflict (clinic_id) do nothing`,
    [
      clinicId,
      settings.mode,
      settings.language,
      settings.tone,
      settings.greeting,
      settings.emergencyText,
      settings.remindersEnabled,
      settings.reminderLeadHours,
    ],
  );

  for (const rule of defaultAvailability()) {
    await query(
      `insert into availability_rules (id, clinic_id, day_of_week, enabled,
                                       start_time, end_time, break_start, break_end,
                                       slot_minutes)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9)
       on conflict (clinic_id, day_of_week) do nothing`,
      [
        rule.id,
        clinicId,
        rule.dayOfWeek,
        rule.enabled,
        rule.startTime,
        rule.endTime,
        rule.breakStart,
        rule.breakEnd,
        rule.slotMinutes,
      ],
    );
  }
}
