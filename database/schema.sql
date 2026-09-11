-- Production PostgreSQL foundation. The running prototype uses the repository
-- interface in src/lib/data/repository.ts until DATABASE_URL is connected.
create extension if not exists btree_gist;

create table clinics (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  timezone text not null default 'Asia/Almaty',
  currency text not null default 'KZT',
  created_at timestamptz not null default now()
);

create table clinic_users (
  clinic_id uuid not null references clinics(id) on delete cascade,
  user_id uuid not null,
  role text not null check (role in ('owner', 'admin', 'viewer')),
  primary key (clinic_id, user_id)
);

create table services (
  id uuid primary key default gen_random_uuid(),
  clinic_id uuid not null references clinics(id) on delete cascade,
  name text not null,
  aliases text[] not null default '{}',
  description text not null default '',
  agent_notes text not null default '',
  price_type text not null check (price_type in ('fixed', 'range', 'after_exam')),
  price_from integer,
  price_to integer,
  duration_minutes integer not null check (duration_minutes between 15 and 240),
  is_active boolean not null default true,
  referral jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table availability_rules (
  id uuid primary key default gen_random_uuid(),
  clinic_id uuid not null references clinics(id) on delete cascade,
  day_of_week smallint not null check (day_of_week between 0 and 6),
  enabled boolean not null default true,
  start_time time not null,
  end_time time not null,
  break_start time,
  break_end time,
  slot_minutes integer not null default 60 check (slot_minutes between 15 and 240),
  unique (clinic_id, day_of_week),
  check (start_time < end_time)
);

create table availability_exceptions (
  id uuid primary key default gen_random_uuid(),
  clinic_id uuid not null references clinics(id) on delete cascade,
  type text not null check (type in ('vacation', 'day_off', 'time_block')),
  start_date date not null,
  end_date date not null,
  start_time time,
  end_time time,
  reason text not null default '',
  created_at timestamptz not null default now(),
  check (start_date <= end_date),
  check (
    (type = 'time_block' and start_time is not null and end_time is not null and start_time < end_time)
    or (type <> 'time_block' and start_time is null and end_time is null)
  )
);

-- Справочник пациентов. Один человек = один нормализованный телефон:
-- «8 747…», «+7 747…» и «77475123321» приводятся к одному phone_key
-- (src/lib/data/phone.ts), поэтому дубликаты не заводятся.
create table patients (
  id uuid primary key default gen_random_uuid(),
  clinic_id uuid not null references clinics(id) on delete cascade,
  name text not null,
  phone text not null,
  phone_key text not null,
  birth_date date,
  notes text,
  source text not null check (source in ('manual', 'whatsapp', 'simulator')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (clinic_id, phone_key)
);

create index patients_clinic_name_idx on patients (clinic_id, name);

create table appointments (
  id uuid primary key default gen_random_uuid(),
  clinic_id uuid not null references clinics(id) on delete cascade,
  service_id uuid not null references services(id),
  patient_name text not null,
  patient_phone text not null,
  starts_at timestamptz not null,
  ends_at timestamptz not null,
  status text not null check (status in ('confirmed', 'pending', 'cancelled', 'completed')),
  source text not null check (source in ('whatsapp', 'admin', 'simulator')),
  notes text,
  reminder_sent_at timestamptz,
  created_at timestamptz not null default now(),
  check (starts_at < ends_at)
);

create table clinic_settings (
  clinic_id uuid primary key references clinics(id) on delete cascade,
  agent_mode text not null default 'draft' check (agent_mode in ('draft', 'automatic', 'paused')),
  language text not null default 'ru',
  tone text not null default 'warm',
  greeting text not null default '',
  emergency_text text not null default '',
  reminders_enabled boolean not null default true,
  reminder_lead_hours smallint not null default 2 check (reminder_lead_hours in (1, 2)),
  updated_at timestamptz not null default now()
);

alter table appointments add constraint no_overlapping_confirmed_appointments
  exclude using gist (
    clinic_id with =,
    tstzrange(starts_at, ends_at, '[)') with &&
  ) where (status = 'confirmed');

create table conversations (
  id uuid primary key default gen_random_uuid(),
  clinic_id uuid not null references clinics(id) on delete cascade,
  external_contact_id text not null,
  patient_name text not null,
  status text not null check (status in ('agent_active', 'waiting_human', 'human_active', 'resolved')),
  intent text not null default 'Новый запрос',
  handoff_reason text,
  last_message_at timestamptz not null default now(),
  unique (clinic_id, external_contact_id)
);

create table messages (
  id uuid primary key default gen_random_uuid(),
  clinic_id uuid not null references clinics(id) on delete cascade,
  conversation_id uuid not null references conversations(id) on delete cascade,
  external_id text,
  role text not null check (role in ('patient', 'agent', 'staff', 'system')),
  body text not null,
  -- Результат отправки исходящего сообщения. Пусто у входящих и у симулятора.
  -- 'draft' — режим черновиков: ответ сохранён, но пациенту не отправлен.
  delivery_status text check (delivery_status in ('sent', 'failed', 'draft')),
  delivery_error text,
  created_at timestamptz not null default now(),
  unique (clinic_id, external_id)
);

create index messages_conversation_idx on messages (conversation_id, created_at);

-- Недоставленные ответы — главный отчёт пилота: это и есть потерянные обращения.
create index messages_failed_idx on messages (clinic_id, created_at desc)
  where delivery_status = 'failed';

create table audit_events (
  id uuid primary key default gen_random_uuid(),
  clinic_id uuid not null references clinics(id) on delete cascade,
  actor_id text not null,
  action text not null,
  entity_type text not null,
  entity_id text not null,
  payload jsonb not null default '{}',
  created_at timestamptz not null default now()
);

-- Журнал защиты от prompt injection: src/lib/security/audit.ts. Рядом с
-- audit_events, но с собственной формой — здесь важны оценка и категории.
create table security_events (
  id uuid primary key default gen_random_uuid(),
  clinic_id uuid not null references clinics(id) on delete cascade,
  conversation_id uuid references conversations(id) on delete set null,
  source text not null check (source in ('input', 'output', 'tool', 'stored_content')),
  action text not null check (action in ('allow', 'monitor', 'restrict', 'handoff', 'denied', 'redacted')),
  score numeric not null default 0,
  categories text[] not null default '{}',
  reason text not null default '',
  -- Не больше 160 символов: полное сообщение пациента сюда не попадает.
  excerpt text not null default '',
  created_at timestamptz not null default now()
);

create index security_events_clinic_idx on security_events (clinic_id, created_at desc);

alter table clinics enable row level security;
alter table clinic_users enable row level security;
alter table services enable row level security;
alter table availability_rules enable row level security;
alter table availability_exceptions enable row level security;
alter table appointments enable row level security;
alter table clinic_settings enable row level security;
alter table conversations enable row level security;
alter table messages enable row level security;
alter table audit_events enable row level security;
alter table patients enable row level security;
alter table security_events enable row level security;

-- Production auth adapter must place allowed clinic ids in the JWT app_metadata.
create policy tenant_services on services
  using (clinic_id::text = any(coalesce((select array_agg(value) from jsonb_array_elements_text(auth.jwt()->'app_metadata'->'clinic_ids')), array[]::text[])));
create policy tenant_availability on availability_rules
  using (clinic_id::text = any(coalesce((select array_agg(value) from jsonb_array_elements_text(auth.jwt()->'app_metadata'->'clinic_ids')), array[]::text[])));
create policy tenant_availability_exceptions on availability_exceptions
  using (clinic_id::text = any(coalesce((select array_agg(value) from jsonb_array_elements_text(auth.jwt()->'app_metadata'->'clinic_ids')), array[]::text[])));
create policy tenant_appointments on appointments
  using (clinic_id::text = any(coalesce((select array_agg(value) from jsonb_array_elements_text(auth.jwt()->'app_metadata'->'clinic_ids')), array[]::text[])));
create policy tenant_clinic_settings on clinic_settings
  using (clinic_id::text = any(coalesce((select array_agg(value) from jsonb_array_elements_text(auth.jwt()->'app_metadata'->'clinic_ids')), array[]::text[])));
create policy tenant_conversations on conversations
  using (clinic_id::text = any(coalesce((select array_agg(value) from jsonb_array_elements_text(auth.jwt()->'app_metadata'->'clinic_ids')), array[]::text[])));
create policy tenant_messages on messages
  using (clinic_id::text = any(coalesce((select array_agg(value) from jsonb_array_elements_text(auth.jwt()->'app_metadata'->'clinic_ids')), array[]::text[])));
create policy tenant_audit on audit_events
  using (clinic_id::text = any(coalesce((select array_agg(value) from jsonb_array_elements_text(auth.jwt()->'app_metadata'->'clinic_ids')), array[]::text[])));
create policy tenant_patients on patients
  using (clinic_id::text = any(coalesce((select array_agg(value) from jsonb_array_elements_text(auth.jwt()->'app_metadata'->'clinic_ids')), array[]::text[])));
create policy tenant_security_events on security_events
  using (clinic_id::text = any(coalesce((select array_agg(value) from jsonb_array_elements_text(auth.jwt()->'app_metadata'->'clinic_ids')), array[]::text[])));
