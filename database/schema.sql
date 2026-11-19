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
-- Общий прайс или свой у каждого врача. Колонка добавляется отдельно, чтобы
-- миграция на работающей базе не пересоздавала таблицу клиник.
alter table clinics add column if not exists pricing_mode text not null default 'shared';
do $$
begin
  alter table clinics add constraint clinics_pricing_mode_check
    check (pricing_mode in ('shared', 'per_staff'));
exception
  when duplicate_object then null;
end $$;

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

-- Неудачные попытки входа по адресу клиента. Счётчик в памяти инстанса на
-- Vercel видел только часть попыток перебора — эта таблица общая для всех.
create table if not exists login_attempts (
  key        text primary key,
  failures   integer not null default 0,
  first_at   timestamptz not null default now()
);

-- Глобальный доступ платформы намеренно отделён от роли пользователя внутри
-- клиники. Владелец клиники не становится оператором DentalFlow лишь потому,
-- что его роль называется owner: членство выдаётся явно и проверяется сервером
-- для каждого запроса внутренней панели.
create table if not exists platform_members (
  user_id    text primary key references admin_users(id) on delete cascade,
  role       text not null check (role in ('platform_owner')),
  created_at timestamptz not null default now()
);
create index if not exists platform_members_role_idx on platform_members (role);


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

-- Сотрудники клиники. У врача может быть своё расписание, свой набор услуг и
-- своя цена — поэтому услуги и рабочие часы лежат в отдельных таблицах, а не
-- в json-колонке: по ним ищет подбор слотов.
create table if not exists staff (
  id            text primary key,
  clinic_id     text not null references clinics(id) on delete cascade,
  first_name    text not null,
  last_name     text not null default '',
  specialty     text not null default '',
  is_active     boolean not null default true,
  schedule_mode text not null default 'clinic' check (schedule_mode in ('clinic', 'custom')),
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);
create index if not exists staff_clinic_idx on staff (clinic_id);

-- Строка здесь означает «сотрудник оказывает эту услугу». Пустой price_type —
-- оказывает по общей цене клиники; отсутствие строки — не оказывает вовсе.
create table if not exists staff_services (
  staff_id         text not null references staff(id) on delete cascade,
  service_id       text not null references services(id) on delete cascade,
  price_type       text check (price_type in ('fixed', 'range', 'after_exam')),
  price_from       integer,
  price_to         integer,
  duration_minutes integer check (duration_minutes between 15 and 240),
  primary key (staff_id, service_id)
);
create index if not exists staff_services_service_idx on staff_services (service_id);

create table if not exists staff_availability_rules (
  staff_id     text not null references staff(id) on delete cascade,
  -- JavaScript-нумерация: 0 — воскресенье, 6 — суббота.
  day_of_week  smallint not null check (day_of_week between 0 and 6),
  enabled      boolean not null default true,
  start_time   time not null,
  end_time     time not null,
  break_start  time,
  break_end    time,
  slot_minutes integer not null default 30 check (slot_minutes between 15 and 240),
  primary key (staff_id, day_of_week),
  check (start_time < end_time)
);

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

-- Отсутствие одного врача: тип staff_absence со ссылкой на сотрудника. Старые
-- типы остаются клиническими, поэтому у них staff_id пуст.
alter table availability_exceptions add column if not exists staff_id text;
do $$
begin
  alter table availability_exceptions drop constraint if exists availability_exceptions_type_check;
  alter table availability_exceptions drop constraint if exists availability_exceptions_check1;
  alter table availability_exceptions drop constraint if exists availability_exceptions_kind_check;
  alter table availability_exceptions add constraint availability_exceptions_type_check
    check (type in ('vacation', 'day_off', 'time_block', 'extra_hours', 'staff_absence'));
  alter table availability_exceptions add constraint availability_exceptions_kind_check
    check (
      (type in ('time_block', 'extra_hours') and start_time is not null and end_time is not null and start_time < end_time)
      or (type in ('vacation', 'day_off', 'staff_absence') and start_time is null and end_time is null)
    );
exception
  when duplicate_object then null;
end $$;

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
  rescheduled_at   timestamptz,
  created_at       timestamptz not null default now(),
  check (starts_at < ends_at)
);
create index if not exists appointments_clinic_starts_idx on appointments (clinic_id, starts_at);

alter table appointments add column if not exists staff_id text;
alter table appointments add column if not exists rescheduled_at timestamptz;
do $$
begin
  alter table appointments add constraint appointments_staff_fk
    foreign key (staff_id) references staff(id) on delete set null;
exception
  when duplicate_object then null;
end $$;
create index if not exists appointments_staff_starts_idx
  on appointments (clinic_id, staff_id, starts_at);

-- Двойная запись на одно время должна быть невозможна на уровне базы, а не только
-- в проверке приложения: вебхук WhatsApp и админка пишут параллельно из разных
-- инстансов, и проверка "сначала select, потом insert" между ними не держит.
--
-- Пересечение считается в пределах одного врача: в клинике с двумя креслами
-- терапевт и ортодонт принимают в одно время, и общее на клинику ограничение
-- отказывало бы во второй записи. Пока сотрудников нет, staff_id пустой у всех
-- записей, и ограничение работает ровно как прежнее — одна запись на время.
--
-- Блок выполняется целиком или никак: если новое ограничение уже стоит, add
-- падает на duplicate_object, и откат подтранзакции возвращает выполненный
-- выше drop. Поэтому повторная миграция не оставляет таблицу без защиты.
do $$
begin
  -- Уже стоит ограничение на все неотменённые записи (блок ниже) — это
  -- подмножество ему не нужно.
  if exists (
    select 1 from pg_constraint where conname = 'no_overlapping_active_staff_appointments'
  ) then
    return;
  end if;
  alter table appointments drop constraint if exists no_overlapping_confirmed_appointments;
  alter table appointments add constraint no_overlapping_confirmed_staff_appointments
    exclude using gist (
      clinic_id with =,
      (coalesce(staff_id, '')) with =,
      tstzrange(starts_at, ends_at, '[)') with &&
    ) where (status = 'confirmed');
exception
  when duplicate_table then null;
  when duplicate_object then null;
end $$;

-- Запись «ждёт подтверждения» — тоже обещанное пациенту время, и занимать его
-- второй раз нельзя. Ограничение выше видело только подтверждённые записи.
-- Новое заменяет его целиком; если в базе уже есть пересекающиеся
-- неподтверждённые записи, блок откатывается и старое ограничение остаётся —
-- миграция не падает, а в логе видно, какие записи развести вручную.
do $$
begin
  alter table appointments drop constraint if exists no_overlapping_confirmed_staff_appointments;
  alter table appointments add constraint no_overlapping_active_staff_appointments
    exclude using gist (
      clinic_id with =,
      (coalesce(staff_id, '')) with =,
      tstzrange(starts_at, ends_at, '[)') with &&
    ) where (status <> 'cancelled');
exception
  when duplicate_table then null;
  when duplicate_object then null;
  when exclusion_violation then
    raise notice 'Пересекающиеся записи «ждёт подтверждения» мешают новому ограничению: разведите их и повторите миграцию.';
end $$;

-- Картотека пациентов.
--
-- Таблица хранит только то, что владелец завёл руками: имя, номер, дату
-- рождения и внутреннюю заметку. Люди, известные клинике по записям и диалогам,
-- здесь не дублируются — список для админки собирается объединением, иначе
-- картотека расходилась бы с расписанием при каждой отмене.
--
-- Уникальность по (clinic_id, phone_key), а не по phone: один и тот же человек
-- приходит как «8 700 …» от владельца и как «7700…» из WhatsApp, и это должна
-- быть одна карточка. Ключ считает приложение — phoneKey() в src/lib/data/phone.ts.
create table if not exists patients (
  id         text primary key,
  clinic_id  text not null references clinics(id) on delete cascade,
  name       text not null,
  phone      text not null,
  phone_key  text not null,
  birth_date date,
  notes      text,
  source     text not null check (source in ('manual', 'whatsapp', 'simulator')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (clinic_id, phone_key)
);
create index if not exists patients_clinic_name_idx on patients (clinic_id, name);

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
  message_kind          text not null default 'conversation_reply'
    check (message_kind in ('conversation_reply', 'reminder')),
  created_at            timestamptz not null default now(),
  foreign key (clinic_id, conversation_id) references conversations (clinic_id, id) on delete cascade
);
create index if not exists messages_conversation_idx
  on messages (clinic_id, conversation_id, created_at);
create unique index if not exists messages_external_id_key
  on messages (clinic_id, external_id) where external_id is not null;
create index if not exists messages_reply_to_idx
  on messages (clinic_id, reply_to_external_id) where reply_to_external_id is not null;

-- Миграция существующей таблицы: напоминание — исходящее сообщение агента, но
-- не ответ агента в тарифном usage. Новые ответы получают default.
alter table messages add column if not exists message_kind text not null default 'conversation_reply';
do $$
begin
  alter table messages add constraint messages_message_kind_check
    check (message_kind in ('conversation_reply', 'reminder'));
exception
  when duplicate_object then null;
end $$;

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

-- Реестр номеров WhatsApp. Одна строка — один номер Meta, и она отвечает на
-- единственный вопрос вебхука: чьё это сообщение. Meta присылает
-- `phone_number_id` в каждом событии, поэтому он и первичный ключ — искать
-- клинику по нему можно одним запросом без разбора остального payload.
--
-- Токен лежит здесь, а не в окружении, потому что окружение одно на весь
-- деплой: с общим WHATSAPP_ACCESS_TOKEN ответ второй клинике ушёл бы под
-- доступами первой. Колонка хранит шифротекст AES-256-GCM (см.
-- src/lib/whatsapp/token-crypto.ts); ключ живёт только в WHATSAPP_TOKEN_KEY,
-- поэтому дамп базы сам по себе доступа к перепискам не даёт.
--
-- Пустая колонка токена — рабочее состояние, а не ошибка: канал тогда ходит
-- под общим WHATSAPP_ACCESS_TOKEN, как было до появления этой таблицы.
create table if not exists whatsapp_channels (
  phone_number_id        text primary key,
  clinic_id              text not null references clinics(id) on delete cascade,
  waba_id                text not null default '',
  display_phone          text not null default '',
  access_token_encrypted text not null default '',
  reminder_template      text not null default 'appointment_reminder_ru',
  reminder_language      text not null default 'ru',
  status                 text not null default 'active' check (status in ('active', 'paused')),
  created_at             timestamptz not null default now(),
  updated_at             timestamptz not null default now()
);
create index if not exists whatsapp_channels_clinic_idx
  on whatsapp_channels (clinic_id, created_at);

-- Тариф клиники хранится отдельно от React-компонентов. Суммы — в тиынах,
-- поэтому ни запись, ни дальнейшее суммирование не используют float.
create table if not exists clinic_billing_settings (
  clinic_id                 text primary key references clinics(id) on delete cascade,
  plan_name                 text not null default 'DentalFlow Standard',
  subscription_kzt_minor    bigint not null default 3990000 check (subscription_kzt_minor >= 0),
  included_agent_replies    integer not null default 1500 check (included_agent_replies > 0),
  overage_policy            text not null default 'soft_limit'
    check (overage_policy in ('soft_limit', 'per_reply', 'hard_limit')),
  updated_at                timestamptz not null default now()
);

-- Версии тарифов Meta. Цена хранится в миллионных долях исходной валюты:
-- этого хватает для ставок меньше одного цента без numeric/float в приложении.
create table if not exists provider_rate_cards (
  id                        text primary key,
  provider                  text not null check (provider in ('meta_whatsapp')),
  category                  text not null
    check (category in ('service', 'utility', 'marketing', 'authentication')),
  currency                  text not null,
  unit_price_micros         bigint not null check (unit_price_micros >= 0),
  free_units_monthly        integer not null default 0 check (free_units_monthly >= 0),
  market                    text,
  effective_from            timestamptz not null,
  effective_to              timestamptz,
  created_at                timestamptz not null default now(),
  check (effective_to is null or effective_to > effective_from)
);
create index if not exists provider_rate_cards_lookup_idx
  on provider_rate_cards (provider, category, market, effective_from desc);

-- Курс — тоже версия настройки. UI никогда не получает сам курс: только уже
-- округлённую сумму и признак оценки.
create table if not exists exchange_rates (
  id                        text primary key,
  base_currency             text not null,
  quote_currency            text not null check (quote_currency = 'KZT'),
  rate_micros               bigint not null check (rate_micros > 0),
  effective_from            timestamptz not null,
  effective_to              timestamptz,
  source                    text not null,
  created_at                timestamptz not null default now(),
  check (effective_to is null or effective_to > effective_from)
);
create index if not exists exchange_rates_lookup_idx
  on exchange_rates (base_currency, quote_currency, effective_from desc);

-- Учёт использования модели нужен только внутренней платформе. Сообщения,
-- промпты и ответы пациентов сюда не попадают: хранится лишь агрегат токенов
-- одного завершённого вызова и применённая версия ставки, если она настроена.
create table if not exists ai_model_rate_cards (
  id                              text primary key,
  provider                        text not null check (provider in ('openai', 'vercel_gateway')),
  model                           text not null,
  currency                        text not null,
  input_price_micros_per_million  bigint not null check (input_price_micros_per_million >= 0),
  output_price_micros_per_million bigint not null check (output_price_micros_per_million >= 0),
  cached_input_price_micros_per_million bigint,
  effective_from                  timestamptz not null,
  effective_to                    timestamptz,
  created_at                      timestamptz not null default now(),
  check (cached_input_price_micros_per_million is null or cached_input_price_micros_per_million >= 0),
  check (effective_to is null or effective_to > effective_from)
);
create index if not exists ai_model_rate_cards_lookup_idx
  on ai_model_rate_cards (provider, model, effective_from desc);

create table if not exists ai_usage_events (
  id                   text primary key,
  clinic_id            text not null references clinics(id) on delete cascade,
  provider             text not null check (provider in ('openai', 'vercel_gateway')),
  model                text not null,
  input_tokens         bigint not null default 0 check (input_tokens >= 0),
  output_tokens        bigint not null default 0 check (output_tokens >= 0),
  reasoning_tokens     bigint not null default 0 check (reasoning_tokens >= 0),
  cached_input_tokens  bigint not null default 0 check (cached_input_tokens >= 0),
  total_tokens         bigint not null default 0 check (total_tokens >= 0),
  rate_card_id         text references ai_model_rate_cards(id),
  source_currency      text,
  original_amount_micros bigint check (original_amount_micros >= 0),
  exchange_rate_id     text references exchange_rates(id),
  exchange_rate_micros bigint check (exchange_rate_micros > 0),
  amount_kzt_minor     bigint check (amount_kzt_minor >= 0),
  occurred_at          timestamptz not null,
  created_at           timestamptz not null default now()
);
create index if not exists ai_usage_events_clinic_period_idx
  on ai_usage_events (clinic_id, occurred_at);

-- WAMID из ответа Graph API связывает delivery webhook с конкретным исходящим
-- сообщением. local_message_id пуст у системных отправок, которые не являются
-- частью диалога; clinic_id остаётся обязательным в любом случае.
create unique index if not exists messages_clinic_id_key on messages (clinic_id, id);
create table if not exists whatsapp_outbound_messages (
  clinic_id                 text not null references clinics(id) on delete cascade,
  wamid                     text not null,
  phone_number_id           text not null,
  local_message_id          text,
  category_hint             text not null default 'unknown'
    check (category_hint in ('service', 'utility', 'marketing', 'authentication', 'unknown')),
  sent_at                   timestamptz not null,
  primary key (clinic_id, wamid),
  foreign key (clinic_id, local_message_id)
    references messages (clinic_id, id) on delete set null (local_message_id)
);
create index if not exists whatsapp_outbound_phone_idx
  on whatsapp_outbound_messages (clinic_id, phone_number_id, sent_at);

-- Неизвестный WAMID всё равно сохраняется для диагностики, но без строки в
-- whatsapp_outbound_messages стоимость ему не начисляется. Уникальность по
-- (clinic, WAMID, status) делает повтор webhook идемпотентным.
create table if not exists whatsapp_usage_events (
  id                        text primary key,
  clinic_id                 text not null references clinics(id) on delete cascade,
  wamid                     text not null,
  phone_number_id           text not null,
  status                    text not null check (status in ('sent', 'delivered', 'read', 'failed')),
  category                  text not null default 'unknown'
    check (category in ('service', 'utility', 'marketing', 'authentication', 'unknown')),
  billable                  boolean,
  occurred_at               timestamptz not null,
  rate_card_id              text references provider_rate_cards(id),
  source_currency           text,
  original_amount_micros    bigint check (original_amount_micros >= 0),
  exchange_rate_id          text references exchange_rates(id),
  exchange_rate_micros      bigint check (exchange_rate_micros > 0),
  amount_kzt_minor          bigint check (amount_kzt_minor >= 0),
  calculated_at             timestamptz,
  -- Только технические поля pricing/error из Meta; payload пациента сюда не пишется.
  metadata                  jsonb not null default '{}',
  created_at                timestamptz not null default now(),
  unique (clinic_id, wamid, status),
  check (jsonb_typeof(metadata) = 'object'),
  check (octet_length(metadata::text) <= 4096)
);
create index if not exists whatsapp_usage_events_period_idx
  on whatsapp_usage_events (clinic_id, occurred_at, status);

-- Начальные версии из утверждённой бизнес-модели. До effective_from события
-- намеренно останутся без цены; исторические записи после обновления ставки не
-- меняются, потому что применённые rate/fx и сумма сохраняются в событии.
insert into provider_rate_cards
  (id, provider, category, currency, unit_price_micros, free_units_monthly,
   market, effective_from)
values
  ('meta-kz-2026-10-service', 'meta_whatsapp', 'service', 'USD', 18000, 1000, 'KZ', '2026-10-01T00:00:00Z'),
  ('meta-kz-2026-10-utility', 'meta_whatsapp', 'utility', 'USD', 18000, 0, 'KZ', '2026-10-01T00:00:00Z'),
  ('meta-kz-2026-10-authentication', 'meta_whatsapp', 'authentication', 'USD', 18000, 0, 'KZ', '2026-10-01T00:00:00Z'),
  ('meta-kz-2026-10-marketing', 'meta_whatsapp', 'marketing', 'USD', 60400, 0, 'KZ', '2026-10-01T00:00:00Z')
on conflict (id) do nothing;

insert into exchange_rates
  (id, base_currency, quote_currency, rate_micros, effective_from, source)
values
  ('usd-kzt-nbrk-2026-09-16', 'USD', 'KZT', 447880000,
   '2026-09-16T00:00:00Z', 'НБРК, версионированная серверная настройка')
on conflict (id) do nothing;

-- Старое ограничение принимало только sent/failed/draft. Delivery webhook
-- добавляет delivered/read, не меняя смысл draft для черновиков агента.
do $$
begin
  alter table messages drop constraint if exists messages_delivery_status_check;
  alter table messages add constraint messages_delivery_status_check
    check (delivery_status in ('sent', 'delivered', 'read', 'failed', 'draft'));
exception
  when duplicate_object then null;
end $$;

-- Составные внешние ключи: без них база разрешает связать врача одной клиники
-- с услугой другой. Одиночный FK на services(id) проверяет только существование
-- строки и ничего не знает о том, чья она, — а промах в clinic_id где-нибудь в
-- коде тогда молча создаёт запись на приём через границу арендатора.
--
-- Ссылаться на пару можно только при уникальности пары в родителе.
create unique index if not exists services_clinic_id_key on services (clinic_id, id);
create unique index if not exists staff_clinic_id_key on staff (clinic_id, id);

-- staff_services связывает две таблицы, у каждой своя клиника, а своей у связки
-- не было — сравнивать было не с чем. Колонка заполняется из сотрудника:
-- строка «сотрудник оказывает услугу» по определению принадлежит его клинике.
alter table staff_services add column if not exists clinic_id text;
update staff_services ss
   set clinic_id = s.clinic_id
  from staff s
 where s.id = ss.staff_id and ss.clinic_id is null;
alter table staff_services alter column clinic_id set not null;

do $$
begin
  alter table staff_services drop constraint if exists staff_services_staff_id_fkey;
  alter table staff_services add constraint staff_services_staff_fk
    foreign key (clinic_id, staff_id) references staff (clinic_id, id) on delete cascade;
exception
  when duplicate_object then null;
end $$;

do $$
begin
  alter table staff_services drop constraint if exists staff_services_service_id_fkey;
  alter table staff_services add constraint staff_services_service_fk
    foreign key (clinic_id, service_id) references services (clinic_id, id) on delete cascade;
exception
  when duplicate_object then null;
end $$;

-- appointments.service_id не имел внешнего ключа вообще. Ключ добавляется как
-- `not valid`: он действует для всех новых и изменяемых строк, но не заставляет
-- миграцию падать на исторических записях, чья услуга давно удалена.
do $$
begin
  alter table appointments add constraint appointments_service_fk
    foreign key (clinic_id, service_id) references services (clinic_id, id) not valid;
exception
  when duplicate_object then null;
end $$;

-- staff_id пустой у записей, созданных до появления сотрудников. Составной ключ
-- по умолчанию (match simple) такие строки не проверяет, поэтому они переживают
-- миграцию, а новые записи уже обязаны указывать врача своей клиники.
--
-- `set null (staff_id)` перечисляет колонку явно: обнулять всю пару нельзя,
-- clinic_id объявлен not null, и удаление сотрудника падало бы на нём вместо
-- того, чтобы оставить запись в календаре без врача.
do $$
begin
  alter table appointments drop constraint if exists appointments_staff_fk;
  alter table appointments add constraint appointments_staff_clinic_fk
    foreign key (clinic_id, staff_id) references staff (clinic_id, id)
    on delete set null (staff_id) not valid;
exception
  when duplicate_object then null;
end $$;

-- Мультиарендность держится на трёх опорах.
--
-- Первая — приложение: каждый запрос репозитория фильтруется по clinic_id, а
-- сессия жёстко привязана к одной клинике. Вторая — маршрутизация: входящее
-- сообщение получает клинику из whatsapp_channels по phone_number_id, а не из
-- константы. Третья — составные внешние ключи выше: даже промах в коде не даст
-- связать сущности разных клиник, потому что база откажет.
--
-- Логин остаётся уникальным глобально (admin_users_email_key), а не в пределах
-- клиники: форма входа спрашивает только почту и пароль, и при уникальности по
-- паре найти пользователя по одной почте было бы нечем. Владелец каждой клиники
-- входит под своим адресом; общие логины вроде `admin` при заведении второй
-- клиники просто недопустимы.
--
-- RLS-политик нет намеренно — они требуют доверенного источника clinic_id внутри
-- сессии базы (JWT Supabase или собственный GUC через set local), которого в этой
-- сборке нет; неработающая политика в файле опаснее её отсутствия, потому что
-- создаёт ложное чувство защиты.

-- Права суперадмина схема больше не выдаёт: логин, записанный здесь, получал бы
-- доступ ко всем клиникам в любой базе, где кто-то заведёт такой логин.
-- Выдаёт `npm run db:migrate` по переменной PLATFORM_OWNER_LOGIN.
-- Уже выданные права этим не отзываются.