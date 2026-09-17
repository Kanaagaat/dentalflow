"use client"

import { useMemo, useState } from "react"
import {
  Activity,
  Bot,
  Building2,
  CircleAlert,
  Coins,
  LogOut,
  MessageCircleMore,
  Plus,
  ShieldCheck,
  TrendingUp,
} from "lucide-react"
import { PageHeader } from "@/components/dashboard/layout/PageHeader"
import { useAsyncData } from "@/components/dashboard/hooks/useAsyncData"
import { apiSend } from "@/components/dashboard/api"
import { Panel } from "@/components/dashboard/ui/Panel"
import { StatusBadge } from "@/components/dashboard/ui/StatusBadge"
import { Button } from "@/components/dashboard/ui/Button"
import { Field, Select, Switch, TextInput } from "@/components/dashboard/ui/Field"
import { EmptyBlock, ErrorBlock, FormMessage, LoadingRows } from "@/components/dashboard/ui/States"
import type { PlatformOverviewResponse, PlatformWabaStatus } from "@/lib/platform/types"
import type { ProvisionedClinic } from "@/lib/platform/provisioning"
import styles from "./SuperadminScreen.module.css"

function currentMonth(): string {
  return new Date().toISOString().slice(0, 7)
}

function previousMonth(month: string): string {
  const [year, value] = month.split("-").map(Number)
  const date = new Date(Date.UTC(year!, value! - 2, 1))
  return date.toISOString().slice(0, 7)
}

function integer(value: number): string {
  return new Intl.NumberFormat("ru-RU").format(value)
}

function money(value: number | null): string {
  return value === null ? "Пока нет данных" : `${integer(value)} ₸`
}

function wabaCopy(status: PlatformWabaStatus): { label: string; tone: "success" | "warning" | "danger" } {
  if (status === "active") return { label: "Подключён", tone: "success" }
  if (status === "paused") return { label: "Приостановлен", tone: "warning" }
  return { label: "Не подключён", tone: "danger" }
}

export function SuperadminScreen({ userEmail }: { userEmail: string }) {
  const initialMonth = useMemo(currentMonth, [])
  const [month, setMonth] = useState(initialMonth)
  const { data, error, isLoading, reload } = useAsyncData<PlatformOverviewResponse>(
    `/api/superadmin/overview?month=${month}`,
  )

  async function logout() {
    await fetch("/api/auth/logout", { method: "POST" })
    window.location.assign("/login")
  }

  return (
    <main className={styles.page}>
      <header className={styles.topbar}>
        <div>
          <p className={styles.brand}>DentalFlow <span>Суперадмин</span></p>
          <p className={styles.access}><ShieldCheck size={15} aria-hidden="true" /> platform_owner · {userEmail}</p>
        </div>
        <button type="button" className={styles.logout} onClick={logout}>
          <LogOut size={16} aria-hidden="true" /> Выйти
        </button>
      </header>

      <p className={styles.securityNote}>
        Внутренний интерфейс DentalFlow. Доступ проверяется на сервере для каждого запроса; роль владельца отдельной клиники его не даёт.
      </p>

      <PageHeader
        title="Использование и маржа"
        description="Агрегированная операционная картина по клиникам. Расходы Meta показаны отдельно: их оплачивают карты клиник."
        action={
          <label className={styles.period}>
            <span className="visually-hidden">Месяц отчёта</span>
            <select value={month} onChange={(event) => setMonth(event.target.value)}>
              <option value={initialMonth}>Текущий месяц</option>
              <option value={previousMonth(initialMonth)}>Прошлый месяц</option>
            </select>
          </label>
        }
      />

      {error ? <ErrorBlock message={error} onRetry={reload} /> : null}
      {isLoading && !data ? <LoadingRows rows={5} label="Загружаем внутренний отчёт…" /> : null}

      {data ? <Overview data={data} onProvisioned={reload} /> : null}
    </main>
  )
}

function Overview({ data, onProvisioned }: { data: PlatformOverviewResponse; onProvisioned: () => void }) {
  if (data.dataSource === "unavailable") {
    return (
      <Panel title="Отчёт недоступен" headingId="superadmin-unavailable-title">
        <EmptyBlock
          icon={<Building2 size={24} aria-hidden="true" />}
          title="Нет подключённого источника платформенных данных"
          description={data.notices[0]}
        />
      </Panel>
    )
  }

  return (
    <div className={styles.content}>
      <section className={styles.metrics} aria-label="Сводные показатели">
        <Metric icon={<Building2 aria-hidden="true" />} label="Клиники" value={integer(data.summary.clinics)} description="клиник в отчёте" />
        <Metric icon={<TrendingUp aria-hidden="true" />} label="Настроенный MRR" value={money(data.summary.configuredMrrKzt)} description="по тарифам, не подтверждение оплаты" />
        <Metric icon={<Bot aria-hidden="true" />} label="Ответы агента" value={integer(data.summary.agentReplies)} description="без напоминаний" />
        <Metric icon={<Activity aria-hidden="true" />} label="Токены AI" value={integer(data.summary.aiTokens)} description="накопятся после деплоя" />
        <Metric icon={<Coins aria-hidden="true" />} label="Стоимость AI" value={money(data.summary.aiCostKzt)} description="нужны версионированные ставки" />
        <Metric icon={<MessageCircleMore aria-hidden="true" />} label="Meta (оценка)" value={money(data.summary.whatsappCostKzt)} description="оплачивается клиниками" />
      </section>

      <Panel
        title="Подключить новую клинику"
        headingId="superadmin-provision-title"
        description="Создаёт изолированную клинику, владельца и при необходимости привязывает номер Meta. Агент стартует в режиме черновиков."
        action={<StatusBadge tone="accent" icon={<Plus size={15} aria-hidden="true" />}>Новый tenant</StatusBadge>}
      >
        <ProvisionClinicForm onProvisioned={onProvisioned} />
      </Panel>

      <Panel
        title="Предупреждения"
        headingId="superadmin-alerts-title"
        action={<StatusBadge tone={data.alerts.length ? "warning" : "success"}>{data.alerts.length ? `${data.alerts.length} активных` : "Нет активных"}</StatusBadge>}
      >
        {data.alerts.length ? (
          <ul className={styles.alerts}>
            {data.alerts.map((alert) => (
              <li key={`${alert.code}-${alert.clinicId}`} className={alert.tone === "danger" ? styles.alertDanger : styles.alertWarning}>
                <CircleAlert size={19} aria-hidden="true" />
                <div><strong>{alert.title}</strong><span>{alert.clinicName} · {alert.description}</span></div>
              </li>
            ))}
          </ul>
        ) : (
          <EmptyBlock title="Критичных сигналов нет" description="Пороговые предупреждения появятся, когда будут накоплены события." />
        )}
      </Panel>

      <Panel
        title="Клиники"
        headingId="superadmin-clinics-title"
        description={`Период: ${data.period.label}; границы считаются в timezone каждой клиники.`}
      >
        {data.clinics.length ? <ClinicTable clinics={data.clinics} /> : <EmptyBlock title="Клиник пока нет" />}
      </Panel>

      <Panel title="О расчётах" headingId="superadmin-calculations-title">
        <ul className={styles.notices}>
          {data.notices.map((notice) => <li key={notice}>{notice}</li>)}
          <li>Операционная прибыль и маржа намеренно не рассчитываются, пока нет надёжных ставок AI и распределённых инфраструктурных расходов.</li>
        </ul>
      </Panel>
    </div>
  )
}

function ProvisionClinicForm({ onProvisioned }: { onProvisioned: () => void }) {
  const [clinic, setClinic] = useState({ name: "", phone: "", address: "", timezone: "Asia/Almaty" })
  const [owner, setOwner] = useState({ login: "", password: "", repeatPassword: "" })
  const [connectWhatsApp, setConnectWhatsApp] = useState(true)
  const [whatsapp, setWhatsapp] = useState({
    phoneNumberId: "", wabaId: "", displayPhone: "", accessToken: "", status: "active" as "active" | "paused",
  })
  const [isSaving, setIsSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [created, setCreated] = useState<ProvisionedClinic | null>(null)

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setError(null)
    setCreated(null)
    if (owner.password !== owner.repeatPassword) {
      setError("Пароли не совпадают.")
      return
    }
    if (connectWhatsApp && !whatsapp.phoneNumberId.trim()) {
      setError("Укажите Phone number ID из Meta или отключите подключение WhatsApp на этом шаге.")
      return
    }
    setIsSaving(true)
    try {
      const result = await apiSend<ProvisionedClinic>("/api/superadmin/clinics", "POST", {
        clinic,
        owner: { login: owner.login, password: owner.password },
        whatsapp: connectWhatsApp ? whatsapp : null,
      })
      setCreated(result)
      setOwner({ login: "", password: "", repeatPassword: "" })
      setWhatsapp({ phoneNumberId: "", wabaId: "", displayPhone: "", accessToken: "", status: "active" })
      onProvisioned()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Не удалось создать клинику.")
    } finally {
      setIsSaving(false)
    }
  }

  return (
    <form className={styles.provision} onSubmit={submit}>
      <div className={styles.formSection}>
        <h3>Клиника</h3>
        <div className={styles.formGrid}>
          <Field label="Название" htmlFor="provision-clinic-name">
            <TextInput id="provision-clinic-name" value={clinic.name} required minLength={2} maxLength={200} onChange={(event) => setClinic({ ...clinic, name: event.target.value })} />
          </Field>
          <Field label="Часовой пояс" htmlFor="provision-clinic-timezone">
            <Select id="provision-clinic-timezone" value={clinic.timezone} onChange={(event) => setClinic({ ...clinic, timezone: event.target.value })}>
              <option value="Asia/Almaty">Алматы, Астана (UTC+5)</option>
              <option value="Asia/Aqtobe">Актобе (UTC+5)</option>
              <option value="Asia/Atyrau">Атырау (UTC+5)</option>
              <option value="Asia/Oral">Уральск (UTC+5)</option>
              <option value="Asia/Bishkek">Бишкек (UTC+6)</option>
            </Select>
          </Field>
          <Field label="Телефон клиники" htmlFor="provision-clinic-phone">
            <TextInput id="provision-clinic-phone" type="tel" value={clinic.phone} maxLength={60} onChange={(event) => setClinic({ ...clinic, phone: event.target.value })} />
          </Field>
          <Field label="Адрес" htmlFor="provision-clinic-address">
            <TextInput id="provision-clinic-address" value={clinic.address} maxLength={300} onChange={(event) => setClinic({ ...clinic, address: event.target.value })} />
          </Field>
        </div>
      </div>

      <div className={styles.formSection}>
        <h3>Владелец клиники</h3>
        <div className={styles.formGrid}>
          <Field label="Логин" htmlFor="provision-owner-login" hint="Уникален во всей DentalFlow">
            <TextInput id="provision-owner-login" value={owner.login} required minLength={3} maxLength={320} autoComplete="username" onChange={(event) => setOwner({ ...owner, login: event.target.value })} />
          </Field>
          <Field label="Пароль" htmlFor="provision-owner-password" hint="Минимум 12 символов, буквы и цифра">
            <TextInput id="provision-owner-password" type="password" value={owner.password} required minLength={12} maxLength={256} autoComplete="new-password" onChange={(event) => setOwner({ ...owner, password: event.target.value })} />
          </Field>
          <Field label="Повторите пароль" htmlFor="provision-owner-password-repeat">
            <TextInput id="provision-owner-password-repeat" type="password" value={owner.repeatPassword} required minLength={12} maxLength={256} autoComplete="new-password" onChange={(event) => setOwner({ ...owner, repeatPassword: event.target.value })} />
          </Field>
        </div>
      </div>

      <div className={styles.formSection}>
        <Switch
          id="provision-connect-whatsapp"
          checked={connectWhatsApp}
          onChange={setConnectWhatsApp}
          label="Подключить WhatsApp сейчас"
          description="Привяжите номер Meta к новой клинике. Без номера клиника всё равно создастся, но не сможет получать сообщения WhatsApp."
          disabled={isSaving}
        />
        {connectWhatsApp ? (
          <div className={`${styles.formGrid} ${styles.whatsappFields}`}>
            <Field label="Phone number ID" htmlFor="provision-phone-number-id" hint="Идентификатор номера в Meta, не сам телефон">
              <TextInput id="provision-phone-number-id" value={whatsapp.phoneNumberId} required onChange={(event) => setWhatsapp({ ...whatsapp, phoneNumberId: event.target.value })} />
            </Field>
            <Field label="WABA ID" htmlFor="provision-waba-id" hint="WhatsApp Business Account ID">
              <TextInput id="provision-waba-id" value={whatsapp.wabaId} onChange={(event) => setWhatsapp({ ...whatsapp, wabaId: event.target.value })} />
            </Field>
            <Field label="Номер для показа" htmlFor="provision-display-phone">
              <TextInput id="provision-display-phone" type="tel" value={whatsapp.displayPhone} onChange={(event) => setWhatsapp({ ...whatsapp, displayPhone: event.target.value })} />
            </Field>
            <Field label="Постоянный access token" htmlFor="provision-access-token" hint="Шифруется до сохранения и не выводится обратно">
              <TextInput id="provision-access-token" type="password" value={whatsapp.accessToken} autoComplete="off" onChange={(event) => setWhatsapp({ ...whatsapp, accessToken: event.target.value })} />
            </Field>
            <Field label="Статус канала" htmlFor="provision-whatsapp-status">
              <Select id="provision-whatsapp-status" value={whatsapp.status} onChange={(event) => setWhatsapp({ ...whatsapp, status: event.target.value as "active" | "paused" })}>
                <option value="active">Активен</option>
                <option value="paused">Приостановлен</option>
              </Select>
            </Field>
          </div>
        ) : null}
      </div>

      <div className={styles.provisionResult} aria-live="polite">
        {error ? <FormMessage tone="danger">{error}</FormMessage> : null}
        {created ? <FormMessage tone="success">Клиника «{created.clinicName}» создана. Логин владельца: {created.ownerLogin}. Агент работает в безопасном режиме черновиков.</FormMessage> : null}
      </div>
      <div className={styles.provisionActions}>
        <p>Далее владельцу нужно войти на `/login`, добавить услуги и проверить агента до включения автоответов.</p>
        <Button variant="primary" type="submit" isBusy={isSaving}>{isSaving ? "Создаём…" : "Создать готовую клинику"}</Button>
      </div>
    </form>
  )
}

function Metric({ icon, label, value, description }: { icon: React.ReactNode; label: string; value: string; description: string }) {
  return <article className={styles.metric}><span className={styles.metricIcon}>{icon}</span><span>{label}</span><strong>{value}</strong><small>{description}</small></article>
}

function ClinicTable({ clinics }: Pick<PlatformOverviewResponse, "clinics">) {
  return (
    <div className={styles.tableScroll} tabIndex={0} aria-label="Таблица клиник: прокрутите по горизонтали при необходимости">
      <table className={styles.table}>
        <thead><tr><th>Клиника</th><th>WhatsApp</th><th>Тариф</th><th>MRR</th><th>Ответы</th><th>Токены AI</th><th>Meta</th><th>Статус</th></tr></thead>
        <tbody>{clinics.map((clinic) => {
          const waba = wabaCopy(clinic.whatsappStatus)
          return <tr key={clinic.clinicId}>
            <td><strong>{clinic.clinicName}</strong><small>{clinic.timezone}</small></td>
            <td><StatusBadge tone={waba.tone}>{waba.label}</StatusBadge></td>
            <td>{clinic.planName}</td>
            <td>{money(clinic.subscriptionKzt)}</td>
            <td>{integer(clinic.agentReplies)} <small>({clinic.usagePercent}%)</small></td>
            <td>{integer(clinic.aiTokens)}</td>
            <td>{money(clinic.whatsappCostKzt)}</td>
            <td><StatusBadge tone={clinic.limitStatus === "exhausted" ? "danger" : clinic.limitStatus === "approaching_limit" ? "warning" : "success"}>{clinic.limitStatus === "exhausted" ? "Лимит исчерпан" : clinic.limitStatus === "approaching_limit" ? "Близко к лимиту" : "В пределах тарифа"}</StatusBadge></td>
          </tr>
        })}</tbody>
      </table>
    </div>
  )
}
