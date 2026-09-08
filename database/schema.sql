-- DentalFlow: производственная схема PostgreSQL.
--
-- Ключи везде text, а не uuid: диалог адресуется номером WhatsApp (`wa_77001234567`),
-- и это единственный идентификатор, который приходит извне. Одинаковые типы ключей
-- в Postgres и в in-memory репозитории означают, что тесты проверяют то же поведение,
-- что работает в проде.
--
-- Файл идемпотентный: `npm run db:migrate` можно запускать повторно.

create extension if not exists btree_gist;

create table if not exists clinics (
  id          text primary key,
  name        text not null,
  timezone    text not null default 'Asia/Almaty',
  currency    text not null default 'KZT',
  phone       text not null default '',
  address     text not null default '',
  created_at  timestamptz not null default now()
);

-- Авторизация админки. Пароль хранится только как scrypt-хеш вместе с солью,
-- сессия — как SHA-256 от токена: утечка таблицы не даёт войти в чужую клинику.
create table if not exists admin_users (
  id            text primary key,
  clinic_id     text not null references clinics(id) on delete cascade,
  email         text not null,
  password_hash text not null,
  role          text not null default 'owner' check (role in ('owner', 'admin', 'viewer')),
  created_at    timestamptz not null default now(),
  last_login_at timestamptz
);
create unique index if not exists admin_users_email_key on admin_users (lower(email));

create table if not exists admin_sessions (
  token_hash text primary key,
  user_id    text not null references admin_users(id) on delete cascade,
  expires_at timestamptz not null,
  created_at timestamptz not null default now()
);
create index if not exists admin_sessions_user_idx on admin_sessions (user_id);
create index if not exists admin_sessions_expires_idx on admin_sessions (expires_at);

create table if not exists services (
  id               text primary key,
  clinic_id        text not null references clinics(id) on delete cascade,
  name             text not null,
  aliases          text[] not null default '{}',
  description      text not null default '',
  agent_notes      text not null default '',
  price_type       text not null check (price_type in ('fixed', 'range', 'after_exam')),
  price_from       integer,
  price_to         integer,
  duration_minutes integer not null check (duration_minutes between 15 and 240),
  is_active        boolean not null default true,
  referral         jsonb,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now()
);
create index if not exists services_clinic_idx on services (clinic_id);

create table if not exists availability_rules (
  id           text primary key,
  clinic_id    text not null references clinics(id) on delete cascade,
  -- JavaScript-нумерация: 0 — воскресенье, 6 — суббота.
  day_of_week  smallint not null check (day_of_week between 0 and 6),
  enabled      boolean not null default true,
  start_time   time not null,
  end_time     time not null,
  break_start  time,
  break_end    time,
  slot_minutes integer not null default 30 check (slot_minutes between 15 and 240),
  unique (clinic_id, day_of_week),
  check (start_time < end_time)
);

create table if not exists availability_exceptions (
  id         text primary key,
  clinic_id  text not null references clinics(id) on delete cascade,
  type       text not null check (type in ('vacation', 'day_off', 'time_block', 'extra_hours')),
  start_date date not null,
  end_date   date not null,
  start_time time,
  end_time   time,
  reason     text not null default '',
  created_at timestamptz not null default now(),
  check (start_date <= end_date),
  check (
    (type in ('time_block', 'extra_hours') and start_time is not null and end_time is not null and start_time < end_time)
    or (type in ('vacation', 'day_off') and start_time is null and end_time is null)
  )
);
create index if not exists availability_exceptions_clinic_idx on availability_exceptions (clinic_id, start_date);

create table if not exists appointments (
  id               text primary key,
  clinic_id        text not null references clinics(id) on delete cascade,
  service_id       text not null,
  patient_name     text not null,
  patient_phone    text not null,
  starts_at        timestamptz not null,
  ends_at          timestamptz not null,
  status           text not null check (status in ('confirmed', 'pending', 'cancelled')),
  source           text not null check (source in ('whatsapp', 'admin', 'simulator')),
  notes            text,
  reminder_sent_at timestamptz,
  created_at       timestamptz not null default now(),
  check (starts_at < ends_at)
);
create index if not exists appointments_clinic_starts_idx on appointments (clinic_id, starts_at);

-- Двойная запись на одно время должна быть невозможна на уровне базы, а не только
-- в проверке приложения: вебхук WhatsApp и админка пишут параллельно из разных
-- инстансов, и проверка "сначала select, потом insert" между ними не держит.
do $$
begin
  alter table appointments add constraint no_overlapping_confirmed_appointments
    exclude using gist (
      clinic_id with =,
      tstzrange(starts_at, ends_at, '[)') with &&
    ) where (status = 'confirmed');
exception
  when duplicate_table then null;
  when duplicate_object then null;
end $$;

create table if not exists clinic_settings (
  clinic_id           text primary key references clinics(id) on delete cascade,
  mode                text not null default 'draft' check (mode in ('draft', 'automatic', 'paused')),
  language            text not null default 'ru' check (language in ('ru', 'kk', 'ru_kk', 'en')),
  tone                text not null default 'warm' check (tone in ('warm', 'neutral', 'formal')),
  greeting            text not null default '',
  emergency_text      text not null default '',
  reminders_enabled   boolean not null default true,
  reminder_lead_hours smallint not null default 2 check (reminder_lead_hours in (1, 2)),
  updated_at          timestamptz not null default now()
);

create table if not exists conversations (
  id              text not null,
  clinic_id       text not null references clinics(id) on delete cascade,
  patient_name    text not null,
  phone_masked    text not null default '',
  status          text not null check (status in ('agent_active', 'waiting_human', 'human_active', 'resolved')),
  intent          text not null default 'Новый запрос',
  unread_count    integer not null default 0,
  handoff_reason  text,
  -- Состояние сценария «предложили слоты → пациент выбрал → подтвердил».
  booking_draft   jsonb,
  last_message_at timestamptz not null default now(),
  created_at      timestamptz not null default now(),
  primary key (clinic_id, id)
);
create index if not exists conversations_clinic_last_message_idx
  on conversations (clinic_id, last_message_at desc);

create table if not exists messages (
  id                    text primary key,
  clinic_id             text not null,
  conversation_id       text not null,
  role                  text not null check (role in ('patient', 'agent', 'staff')),
  body                  text not null,
  -- id сообщения у Meta. Защищает от повторной обработки при ретраях вебхука.
  external_id           text,
  -- Входящее сообщение, на которое отвечал агент.
  reply_to_external_id  text,
  reply_delivered_at    timestamptz,
  delivery_status       text check (delivery_status in ('sent', 'failed', 'draft')),
  delivery_error        text,
  created_at            timestamptz not null default now(),
  foreign key (clinic_id, conversation_id) references conversations (clinic_id, id) on delete cascade
);
create index if not exists messages_conversation_idx
  on messages (clinic_id, conversation_id, created_at);
create unique index if not exists messages_external_id_key
  on messages (clinic_id, external_id) where external_id is not null;
create index if not exists messages_reply_to_idx
  on messages (clinic_id, reply_to_external_id) where reply_to_external_id is not null;

create table if not exists audit_events (
  id          text primary key,
  clinic_id   text not null references clinics(id) on delete cascade,
  actor_id    text not null,
  action      text not null,
  entity_type text not null,
  entity_id   text not null,
  payload     jsonb not null default '{}',
  created_at  timestamptz not null default now()
);
create index if not exists audit_events_clinic_idx on audit_events (clinic_id, created_at desc);

-- Мультиарендность здесь обеспечивается приложением: каждый запрос репозитория
-- фильтруется по clinic_id, а сессия жёстко привязана к одной клинике.
-- RLS-политик нет намеренно — они требуют доверенного источника JWT (Supabase auth
-- или собственный GUC), которого в этой сборке нет; неработающая политика в файле
-- опаснее её отсутствия, потому что создаёт ложное чувство защиты.
