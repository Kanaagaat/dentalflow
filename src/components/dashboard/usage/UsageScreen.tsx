"use client"

import { useMemo, useState, type CSSProperties } from "react"
import {
  Activity,
  Bot,
  CalendarCheck,
  CheckCircle2,
  Clock3,
  HelpCircle,
  MessageCircleMore,
  ReceiptText,
  Sparkles,
  TriangleAlert,
  WifiOff,
} from "lucide-react"
import { PageHeader } from "@/components/dashboard/layout/PageHeader"
import { Panel } from "@/components/dashboard/ui/Panel"
import { StatusBadge } from "@/components/dashboard/ui/StatusBadge"
import { EmptyBlock, ErrorBlock, LoadingRows } from "@/components/dashboard/ui/States"
import { useAsyncData } from "@/components/dashboard/hooks/useAsyncData"
import type { UsageResponse, WhatsAppCategory } from "@/lib/usage/types"
import styles from "./UsageScreen.module.css"

type ChartMetric = "agentReplies" | "whatsappDelivered" | "whatsappCostKzt"

const CATEGORY_COPY: Record<
  WhatsAppCategory | "failed",
  { label: string; description: string }
> = {
  service: { label: "Сервисные", description: "Ответы внутри диалога с пациентом" },
  utility: { label: "Служебные", description: "Напоминания и операционные шаблоны" },
  marketing: { label: "Маркетинговые", description: "Рассылки и продвижение" },
  authentication: { label: "Подтверждение", description: "Коды и проверка личности" },
  unknown: { label: "Без категории", description: "Meta не передала надёжную категорию" },
  failed: { label: "Не доставлены", description: "Не входят в расходы" },
}

const CHART_COPY: Record<ChartMetric, { label: string; suffix: string }> = {
  agentReplies: { label: "Ответы агента", suffix: "ответов" },
  whatsappDelivered: { label: "Сообщения WhatsApp", suffix: "доставлено" },
  whatsappCostKzt: { label: "Расходы", suffix: "₸" },
}

function money(value: number): string {
  return `${integer(value)} ₸`
}

function integer(value: number): string {
  return new Intl.NumberFormat("ru-RU").format(value)
}

function percent(value: number | null): string {
  return value === null ? "Пока недостаточно данных" : `${value}%`
}

function duration(value: number | null): string {
  if (value === null) return "Пока недостаточно данных"
  if (value < 60) return `${value} сек.`
  const minutes = Math.floor(value / 60)
  const seconds = value % 60
  return seconds ? `${minutes} мин. ${seconds} сек.` : `${minutes} мин.`
}

function shortDate(value: string): string {
  return new Intl.DateTimeFormat("ru-RU", { day: "numeric", month: "short" }).format(
    new Date(`${value}T12:00:00Z`),
  )
}

function dateTime(value: string | null): string {
  if (!value) return "Статусы пока не поступали"
  return new Intl.DateTimeFormat("ru-RU", {
    day: "numeric",
    month: "long",
    hour: "2-digit",
    minute: "2-digit",
  }).format(new Date(value))
}

export function UsageScreen() {
  const [period, setPeriod] = useState("current_month")
  const [from, setFrom] = useState("")
  const [to, setTo] = useState("")
  const [customQuery, setCustomQuery] = useState("")
  const [chartMetric, setChartMetric] = useState<ChartMetric>("agentReplies")
  const url = period === "custom"
    ? customQuery
      ? `/api/dashboard/usage?period=custom&${customQuery}`
      : null
    : `/api/dashboard/usage?period=${period}`
  const { data, error, isLoading, reload } = useAsyncData<UsageResponse>(url)

  const isEmpty = Boolean(
    data &&
      data.activity.incomingMessages === 0 &&
      data.activity.agentReplies === 0 &&
      data.activity.staffReplies === 0 &&
      data.whatsapp.delivered === 0 &&
      data.whatsapp.failed === 0 &&
      data.agentValue.appointmentsCreated === 0,
  )

  function changePeriod(value: string) {
    setPeriod(value)
    if (value === "custom") setCustomQuery("")
  }

  function applyCustom(event?: React.FormEvent) {
    event?.preventDefault()
    if (!from || !to) return
    setCustomQuery(`from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`)
  }

  return (
    <>
      <PageHeader
        title="Использование и расходы"
        description="Здесь видно, что входит в тариф, сколько сообщений обработано и какие расходы ожидаются к концу месяца."
        action={
          <label className={styles.periodSelect}>
            <span className="visually-hidden">Период отчёта</span>
            <select value={period} onChange={(event) => changePeriod(event.target.value)}>
              <option value="current_month">Текущий месяц</option>
              <option value="previous_month">Прошлый месяц</option>
              <option value="custom">Произвольный диапазон</option>
            </select>
          </label>
        }
      />

      {period === "custom" ? (
        <form className={styles.customPeriod} onSubmit={applyCustom}>
          <label>
            С
            <input type="date" value={from} onChange={(event) => setFrom(event.target.value)} required />
          </label>
          <label>
            По
            <input type="date" value={to} onChange={(event) => setTo(event.target.value)} required />
          </label>
          <button type="submit" onClick={() => applyCustom()}>Показать</button>
        </form>
      ) : null}

      {error ? <ErrorBlock message={error} onRetry={reload} /> : null}
      {isLoading && !data ? (
        <div className={styles.loading}>
          <LoadingRows rows={2} label="Загружаем тариф и расходы…" />
          <LoadingRows rows={4} label="Загружаем активность…" />
        </div>
      ) : null}
      {period === "custom" && !customQuery && !error ? (
        <Panel title="Выберите даты">
          <EmptyBlock
            icon={<Activity size={22} aria-hidden="true" />}
            title="Укажите начало и конец периода"
            description="Максимальный диапазон — 366 дней. Даты считаются во временной зоне клиники."
          />
        </Panel>
      ) : null}

      {data ? (
        <div className={styles.page}>
          <section className={styles.status} aria-labelledby="usage-status-title">
            <StatusCard data={data} isEmpty={isEmpty} />
          </section>

          <div className={styles.replies}>
            <Panel title="Ответы агента" headingId="agent-replies-title">
              <Replies data={data} />
            </Panel>
          </div>

          <div className={styles.costs}>
            <Panel
              title="Расходы"
              headingId="costs-title"
              description="Подписка DentalFlow и оценка списаний Meta показываются отдельно."
            >
              <Costs data={data} />
            </Panel>
          </div>

          <div className={styles.value}>
            <Panel title="Что сделал агент" headingId="agent-value-title">
              <AgentValue data={data} />
            </Panel>
          </div>

          <div className={styles.activity}>
            <Panel title="Активность" headingId="activity-title">
              <ActivityMetrics data={data} />
            </Panel>
          </div>

          <div className={styles.whatsapp}>
            <Panel
              title="Сообщения WhatsApp"
              headingId="whatsapp-title"
              description="В сумму входят только сообщения с подтверждением delivered от Meta."
              action={
                <StatusBadge tone={data.whatsapp.connected ? "success" : "danger"}>
                  {data.whatsapp.connected ? "Подключён" : "Отключён"}
                </StatusBadge>
              }
            >
              <WhatsAppBreakdown data={data} />
            </Panel>
          </div>

          <div className={styles.chart}>
            <Panel title="Динамика по дням" headingId="usage-chart-title">
              <UsageChart data={data} metric={chartMetric} onMetricChange={setChartMetric} />
            </Panel>
          </div>

          <section className={styles.explanation} aria-label="Объяснение расчётов">
            <CalculationExplanation data={data} />
          </section>
        </div>
      ) : null}
    </>
  )
}

function StatusCard({ data, isEmpty }: { data: UsageResponse; isEmpty: boolean }) {
  let icon = <CheckCircle2 size={22} aria-hidden="true" />
  let title = "Всё в пределах тарифа"
  let copy = `Использовано ${data.plan.usagePercent}% включённых ответов.`
  let tone: "success" | "warning" | "danger" = "success"
  if (!data.whatsapp.connected) {
    icon = <WifiOff size={22} aria-hidden="true" />
    title = "WhatsApp отключён"
    copy = "Ответы и активность доступны, но статусы доставки и расходы Meta не обновляются."
    tone = "danger"
  } else if (isEmpty) {
    icon = <Sparkles size={22} aria-hidden="true" />
    title = "За выбранный период активности пока нет"
    copy = "Ответы, подтверждённые доставки и записи появятся здесь после начала работы."
  } else if (data.dataFreshness.status === "delayed") {
    icon = <Clock3 size={22} aria-hidden="true" />
    title = "Данные обновляются с задержкой"
    copy = "Последние события Meta могли ещё не попасть в отчёт."
    tone = "warning"
  } else if (data.plan.limitStatus === "exhausted") {
    icon = <TriangleAlert size={22} aria-hidden="true" />
    title = "Включённый лимит исчерпан"
    copy = data.plan.overagePolicy === "soft_limit"
      ? "Агент продолжает работу, дополнительные условия согласуются отдельно."
      : "Дальнейшая работа зависит от настроек тарифа."
    tone = "warning"
  } else if (data.plan.limitStatus === "approaching_limit") {
    icon = <TriangleAlert size={22} aria-hidden="true" />
    title = "Использовано 80% или больше"
    copy = `Осталось ${integer(data.plan.remainingAgentReplies)} ответов до включённого лимита.`
    tone = "warning"
  }
  return (
    <div className={`${styles.statusCard} ${styles[`status_${tone}`]}`}>
      <span className={styles.statusIcon}>{icon}</span>
      <div className={styles.statusText}>
        <p className={styles.eyebrow}>{data.period.label}</p>
        <h2 id="usage-status-title">{title}</h2>
        <p>{copy}</p>
      </div>
      <StatusBadge tone={tone}>{data.dataFreshness.label}</StatusBadge>
    </div>
  )
}

function Replies({ data }: { data: UsageResponse }) {
  const cappedPercent = Math.min(100, data.plan.usagePercent)
  return (
    <div className={styles.replyCard}>
      <div className={styles.replySummary}>
        <div>
          <span className={styles.bigNumber}>{integer(data.plan.usedAgentReplies)}</span>
          <span className={styles.muted}> из {integer(data.plan.includedAgentReplies)}</span>
        </div>
        <div className={styles.remaining}>
          <span>{integer(data.plan.remainingAgentReplies)}</span>
          <small>осталось</small>
        </div>
      </div>
      <div
        className={styles.progressTrack}
        role="progressbar"
        aria-label="Использование включённых ответов агента"
        aria-valuemin={0}
        aria-valuemax={data.plan.includedAgentReplies}
        aria-valuenow={Math.min(data.plan.usedAgentReplies, data.plan.includedAgentReplies)}
        aria-valuetext={`${data.plan.usagePercent}% использовано`}
      >
        <span
          className={styles.progressValue}
          data-warning={data.plan.limitStatus !== "within_limit" || undefined}
          style={{ "--progress": `${cappedPercent}%` } as CSSProperties}
        />
      </div>
      <div className={styles.progressLabels}>
        <span>{data.plan.usagePercent}% использовано</span>
        <span>{data.plan.name}</span>
      </div>
    </div>
  )
}

function Costs({ data }: { data: UsageResponse }) {
  return (
    <div className={styles.costContent}>
      <div className={styles.metricGrid}>
        <Metric label="Подписка DentalFlow" value={money(data.costs.subscriptionKzt)} />
        <Metric label="Расходы WhatsApp" value={money(data.costs.whatsappActualKzt)} />
        <Metric
          emphasized
          label="Ожидаемые расходы за месяц"
          value={
            data.costs.expectedTotalKzt === null
              ? "Прогноз появится после накопления данных"
              : money(data.costs.expectedTotalKzt)
          }
        />
      </div>
      <div className={styles.costNotes}>
        <p>Подписка оплачивается DentalFlow.</p>
        <p>
          Meta списывает WhatsApp отдельно с карты клиники. Сумма оценочная и включает только
          подтверждённые доставки; недоставленные сообщения не оплачиваются.
        </p>
      </div>
    </div>
  )
}

function Metric({
  label,
  value,
  emphasized = false,
}: {
  label: string
  value: string
  emphasized?: boolean
}) {
  return (
    <div className={emphasized ? styles.metricEmphasized : styles.metric}>
      <span className={styles.metricLabel}>{label}</span>
      <strong className={styles.metricValue}>{value}</strong>
    </div>
  )
}

function ActivityMetrics({ data }: { data: UsageResponse }) {
  return (
    <div className={styles.compactMetrics}>
      <Metric label="Входящие сообщения" value={integer(data.activity.incomingMessages)} />
      <Metric label="Ответы агента" value={integer(data.activity.agentReplies)} />
      <Metric label="Ответы сотрудников" value={integer(data.activity.staffReplies)} />
      <Metric
        label="Без участия сотрудника"
        value={percent(data.activity.handledWithoutStaffPercent)}
      />
    </div>
  )
}

function AgentValue({ data }: { data: UsageResponse }) {
  return (
    <div className={styles.valueMetrics}>
      <ValueMetric icon={<CalendarCheck />} label="Записи, созданные агентом" value={integer(data.agentValue.appointmentsCreated)} />
      <ValueMetric icon={<Clock3 />} label="Ответы в нерабочее время" value={data.agentValue.afterHoursReplies === null ? "Пока недостаточно данных" : integer(data.agentValue.afterHoursReplies)} />
      <ValueMetric icon={<Bot />} label="Диалоги без сотрудника" value={percent(data.agentValue.handledWithoutStaffPercent)} />
      <ValueMetric icon={<Sparkles />} label="Среднее время первого ответа" value={duration(data.agentValue.averageFirstResponseSeconds)} />
    </div>
  )
}

function ValueMetric({ icon, label, value }: { icon: React.ReactNode; label: string; value: string }) {
  return (
    <div className={styles.valueMetric}>
      <span className={styles.valueIcon} aria-hidden="true">{icon}</span>
      <div><span>{label}</span><strong>{value}</strong></div>
    </div>
  )
}

function WhatsAppBreakdown({ data }: { data: UsageResponse }) {
  return (
    <div>
      <div className={styles.whatsappSummary}>
        <Metric label="Доставлено" value={integer(data.whatsapp.delivered)} />
        <Metric label="Не доставлено" value={integer(data.whatsapp.failed)} />
        <div className={styles.lastUpdate}>
          <span>Последнее обновление</span>
          <strong>{dateTime(data.whatsapp.lastUpdatedAt)}</strong>
        </div>
      </div>
      <ul className={styles.categoryList}>
        {data.whatsapp.categories.map((item) => {
          const copy = CATEGORY_COPY[item.category]
          return (
            <li key={item.category}>
              <div>
                <strong>{copy.label}</strong>
                <span>{copy.description}</span>
              </div>
              <div className={styles.categoryValues}>
                <span>{integer(item.delivered)}</span>
                <strong>{item.amountKzt === null ? "Пока недостаточно данных" : money(item.amountKzt)}</strong>
              </div>
            </li>
          )
        })}
      </ul>
    </div>
  )
}

function UsageChart({
  data,
  metric,
  onMetricChange,
}: {
  data: UsageResponse
  metric: ChartMetric
  onMetricChange: (metric: ChartMetric) => void
}) {
  const values = useMemo(() => data.daily.map((item) => item[metric]), [data.daily, metric])
  const maximum = Math.max(1, ...values)
  return (
    <div className={styles.chartContent}>
      <div className={styles.segmented} role="group" aria-label="Показатель графика">
        {(Object.keys(CHART_COPY) as ChartMetric[]).map((key) => (
          <button key={key} type="button" aria-pressed={metric === key} onClick={() => onMetricChange(key)}>
            {CHART_COPY[key].label}
          </button>
        ))}
      </div>
      <div className={styles.plotScroll}>
        <div className={styles.plot} style={{ "--columns": data.daily.length } as CSSProperties}>
          {data.daily.map((item) => {
            const value = item[metric]
            const height = value === 0 ? 2 : Math.max(6, Math.round((value / maximum) * 100))
            const label = `${shortDate(item.date)}: ${integer(value)} ${CHART_COPY[metric].suffix}`
            return (
              <div className={styles.barColumn} key={item.date}>
                <div className={styles.barArea}>
                  <button
                    type="button"
                    className={styles.barButton}
                    aria-label={label}
                    style={{ "--bar-height": `${height}%` } as CSSProperties}
                  >
                    <span role="tooltip" className={styles.tooltip}>{label}</span>
                  </button>
                </div>
                <span>{shortDate(item.date)}</span>
              </div>
            )
          })}
        </div>
      </div>
      <details className={styles.chartTable}>
        <summary>Таблица данных графика</summary>
        <div className={styles.tableScroll}>
          <table>
            <thead><tr><th>Дата</th><th>Ответы агента</th><th>Доставлено WhatsApp</th><th>Расходы</th></tr></thead>
            <tbody>
              {data.daily.map((item) => (
                <tr key={item.date}><td>{shortDate(item.date)}</td><td>{item.agentReplies}</td><td>{item.whatsappDelivered}</td><td>{money(item.whatsappCostKzt)}</td></tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </div>
  )
}

function CalculationExplanation({ data }: { data: UsageResponse }) {
  return (
    <details className={styles.explanationBox}>
      <summary>
        <span><HelpCircle size={20} aria-hidden="true" />Как считаются расходы?</span>
      </summary>
      <div>
        <p><strong>Подписка.</strong> Фиксированная сумма за DentalFlow берётся из тарифа вашей клиники.</p>
        <p><strong>WhatsApp.</strong> Meta списывает деньги отдельно с карты клиники. В оценку попадает сообщение только после статуса delivered. Failed не оплачивается, а sent/read сами по себе не создают повторную сумму.</p>
        <p><strong>Прогноз.</strong> {data.costs.forecastMethod}</p>
        <p>Курс и тариф фиксируются на сервере на дату события. Итог Meta остаётся оценочным до сверки со счётом WABA.</p>
      </div>
    </details>
  )
}
