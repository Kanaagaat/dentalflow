"use client";

import {
  Activity,
  ArrowLeft,
  Bot,
  CalendarDays,
  Check,
  ChevronRight,
  CircleAlert,
  Clock3,
  Download,
  LayoutDashboard,
  List,
  MessageCircleMore,
  Pause,
  Play,
  Save,
  Send,
  Settings,
  ShieldCheck,
  Sparkles,
  Stethoscope,
  Table2,
  UserRound,
  UsersRound,
  type LucideIcon,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import type {
  AgentReply,
  AgentSettings,
  AvailabilityRule,
  Conversation,
  DashboardSummary,
  DentalService,
} from "@/lib/domain-types";

type ViewId = "overview" | "schedule" | "services" | "conversations" | "simulator" | "settings";

const navigation: Array<{ id: ViewId; label: string; icon: LucideIcon }> = [
  { id: "overview", label: "Обзор", icon: LayoutDashboard },
  { id: "schedule", label: "Расписание", icon: CalendarDays },
  { id: "services", label: "Услуги и цены", icon: Stethoscope },
  { id: "conversations", label: "Диалоги", icon: MessageCircleMore },
  { id: "simulator", label: "Тест агента", icon: Bot },
  { id: "settings", label: "Настройки", icon: Settings },
];

const weekdayNames: Record<number, string> = {
  0: "Воскресенье",
  1: "Понедельник",
  2: "Вторник",
  3: "Среда",
  4: "Четверг",
  5: "Пятница",
  6: "Суббота",
};

async function jsonRequest<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, init);
  const body = await response.json();
  if (!response.ok) throw new Error(body.error ?? "Не удалось выполнить запрос");
  return body as T;
}

function formatDate(value: string) {
  return new Intl.DateTimeFormat("ru-RU", {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  }).format(new Date(value));
}

function formatPrice(service: DentalService) {
  if (service.priceType === "after_exam") return "После осмотра";
  const from = service.priceFrom?.toLocaleString("ru-RU") ?? "—";
  if (service.priceType === "range") {
    return `${from}–${service.priceTo?.toLocaleString("ru-RU") ?? "—"} ₸`;
  }
  return `${from} ₸`;
}

function modeLabel(mode: AgentSettings["mode"]) {
  if (mode === "automatic") return "Автоответы включены";
  if (mode === "paused") return "Агент остановлен";
  return "Режим черновиков";
}

export function DentalAdmin() {
  const [view, setView] = useState<ViewId>("overview");
  const [data, setData] = useState<DashboardSummary | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const load = async () => {
    try {
      setError("");
      setData(await jsonRequest<DashboardSummary>("/api/dashboard"));
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : "Не удалось загрузить данные");
    }
  };

  useEffect(() => {
    void load();
  }, []);

  const showNotice = (message: string) => {
    setNotice(message);
    window.setTimeout(() => setNotice(""), 3500);
  };

  const updateService = async (service: DentalService) => {
    const updated = await jsonRequest<DentalService>("/api/services", {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(service),
    });
    setData((current) =>
      current
        ? { ...current, services: current.services.map((item) => (item.id === updated.id ? updated : item)) }
        : current,
    );
    showNotice("Услуга сохранена");
  };

  const updateAvailability = async (rule: AvailabilityRule) => {
    const updated = await jsonRequest<AvailabilityRule>("/api/availability", {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(rule),
    });
    setData((current) =>
      current
        ? {
            ...current,
            availability: current.availability.map((item) =>
              item.id === updated.id ? updated : item,
            ),
          }
        : current,
    );
    showNotice("Расписание обновлено");
  };

  const updateSettings = async (settings: AgentSettings) => {
    const updated = await jsonRequest<AgentSettings>("/api/settings", {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(settings),
    });
    setData((current) => (current ? { ...current, agentSettings: updated } : current));
    showNotice("Настройки агента сохранены");
  };

  if (!data) {
    return (
      <main className="center-state">
        <div className="loading-mark" aria-hidden="true"><Activity /></div>
        <h1>{error ? "Не удалось открыть DentalFlow" : "Загружаем рабочее место"}</h1>
        <p>{error || "Подготавливаем расписание и диалоги…"}</p>
        {error ? <button className="button primary" onClick={() => void load()}>Повторить</button> : null}
      </main>
    );
  }

  const activeNav = navigation.find((item) => item.id === view) ?? navigation[0];

  return (
    <div className="app-shell">
      <a className="skip-link" href="#main-content">К основному содержимому</a>
      <aside className="sidebar">
        <div className="brand">
          <span className="brand-mark" aria-hidden="true"><Sparkles /></span>
          <span><strong>DentalFlow</strong><small>ИИ-администратор</small></span>
        </div>
        <nav aria-label="Основная навигация">
          {navigation.map((item) => {
            const Icon = item.icon;
            return (
              <button
                className={`nav-item ${view === item.id ? "active" : ""}`}
                key={item.id}
                onClick={() => setView(item.id)}
                aria-current={view === item.id ? "page" : undefined}
              >
                <Icon aria-hidden="true" />
                <span>{item.label}</span>
                {item.id === "conversations" && data.metrics.waitingHuman > 0 ? (
                  <span className="nav-count">{data.metrics.waitingHuman}</span>
                ) : null}
              </button>
            );
          })}
        </nav>
        <div className="sidebar-status">
          <div className={`status-light ${data.agentSettings.mode}`} aria-hidden="true" />
          <div><strong>{modeLabel(data.agentSettings.mode)}</strong><span>WhatsApp ещё не подключён</span></div>
        </div>
        <a className="pilot-back-link" href="/dashboard">
          <ArrowLeft aria-hidden="true" />
          Вернуться в админку
        </a>
      </aside>

      <div className="workspace">
        <header className="topbar">
          <div>
            <p className="eyebrow">{data.clinic.name}</p>
            <h1>{activeNav.label}</h1>
          </div>
          <a className="pilot-home-link" href="/dashboard">
            <ArrowLeft aria-hidden="true" />
            Админка
          </a>
          <button className="profile-button" aria-label="Открыть профиль владельца">
            <span className="avatar">АМ</span>
            <span className="profile-copy"><strong>Владелец</strong><small>Администратор</small></span>
            <ChevronRight aria-hidden="true" />
          </button>
        </header>

        <div className="mobile-nav" role="navigation" aria-label="Разделы">
          {navigation.map((item) => {
            const Icon = item.icon;
            return (
              <button key={item.id} className={view === item.id ? "active" : ""} onClick={() => setView(item.id)}>
                <Icon aria-hidden="true" /><span>{item.label}</span>
              </button>
            );
          })}
        </div>

        <main id="main-content" className="main-content" tabIndex={-1}>
          {view === "overview" ? <Overview data={data} onNavigate={setView} /> : null}
          {view === "schedule" ? (
            <ScheduleView data={data} onUpdate={updateAvailability} />
          ) : null}
          {view === "services" ? (
            <ServicesView services={data.services} onUpdate={updateService} />
          ) : null}
          {view === "conversations" ? (
            <ConversationsView conversations={data.conversations} />
          ) : null}
          {view === "simulator" ? <SimulatorView greeting={data.agentSettings.greeting} onActivity={load} /> : null}
          {view === "settings" ? (
            <SettingsView settings={data.agentSettings} onSave={updateSettings} />
          ) : null}
        </main>
      </div>
      {notice ? <div className="toast" role="status"><Check aria-hidden="true" />{notice}</div> : null}
    </div>
  );
}

function MetricCard({ icon: Icon, label, value, note, tone = "default" }: {
  icon: LucideIcon;
  label: string;
  value: string;
  note: string;
  tone?: "default" | "warning" | "success";
}) {
  return (
    <article className={`metric-card ${tone}`}>
      <div className="metric-icon"><Icon aria-hidden="true" /></div>
      <div><p>{label}</p><strong>{value}</strong><span>{note}</span></div>
    </article>
  );
}

function Overview({ data, onNavigate }: { data: DashboardSummary; onNavigate: (view: ViewId) => void }) {
  const serviceById = new Map(data.services.map((service) => [service.id, service]));
  const waiting = data.conversations.filter((item) => item.status === "waiting_human");
  return (
    <div className="view-stack">
      <section className="page-intro">
        <div><h2>Доброе утро</h2><p>Вот что происходит в клинике и где нужно ваше внимание.</p></div>
        <button className="button primary" onClick={() => onNavigate("simulator")}><Bot />Протестировать агента</button>
      </section>
      <section className="metrics-grid" aria-label="Основные показатели">
        <MetricCard icon={MessageCircleMore} label="Новые обращения" value={String(data.metrics.newConversations)} note="Есть непрочитанные" />
        <MetricCard icon={CircleAlert} label="Потеряно раньше" value="6 из 20" note="Цель: не больше 2" tone="warning" />
        <MetricCard icon={CalendarDays} label="Ближайшие записи" value={String(data.metrics.upcomingAppointments)} note="В расписании" />
        <MetricCard icon={ShieldCheck} label="Нужен человек" value={String(data.metrics.waitingHuman)} note="Проверить сейчас" tone={data.metrics.waitingHuman ? "warning" : "success"} />
      </section>

      <section className="goal-card">
        <div className="goal-copy"><span>Цель пилота</span><strong>Снизить потерю обращений до 1–2 из 20</strong><p>Текущая точка отсчёта: 30% диалогов теряются до записи.</p></div>
        <div className="goal-progress" aria-label="Прогресс будет рассчитан после начала пилота"><span>Базовая линия</span><div><i /></div><small>Новые данные появятся после подключения WhatsApp</small></div>
      </section>

      <div className="two-column">
        <section className="panel">
          <div className="panel-header"><div><h3>Ближайшие записи</h3><p>Следующие подтверждённые приёмы</p></div><button className="text-button" onClick={() => onNavigate("schedule")}>Расписание <ChevronRight /></button></div>
          <div className="appointment-list">
            {data.appointments.map((appointment) => (
              <article className="appointment-row" key={appointment.id}>
                <span className="time-badge"><Clock3 />{formatDate(appointment.startsAt).split(", ").at(-1)}</span>
                <div><strong>{appointment.patientName}</strong><span>{serviceById.get(appointment.serviceId)?.name ?? "Приём"}</span></div>
                <span className="date-copy">{formatDate(appointment.startsAt).split(", ")[0]}</span>
              </article>
            ))}
          </div>
        </section>
        <section className="panel">
          <div className="panel-header"><div><h3>Требуют ответа</h3><p>Агент остановился и ждёт вас</p></div><button className="text-button" onClick={() => onNavigate("conversations")}>Все диалоги <ChevronRight /></button></div>
          {waiting.length ? waiting.map((conversation) => (
            <article className="attention-row" key={conversation.id}>
              <span className="avatar small">{conversation.patientName.slice(0, 2).toUpperCase()}</span>
              <div><strong>{conversation.patientName}</strong><span>{conversation.handoffReason}</span></div>
              <span className="status-pill warning">Нужен ответ</span>
            </article>
          )) : <EmptyState text="Нет диалогов, ожидающих человека" />}
        </section>
      </div>
    </div>
  );
}

function ScheduleView({ data, onUpdate }: { data: DashboardSummary; onUpdate: (rule: AvailabilityRule) => Promise<void> }) {
  const [saving, setSaving] = useState<string | null>(null);
  const [appointmentView, setAppointmentView] = useState<"table" | "list">("table");
  const serviceById = new Map(data.services.map((service) => [service.id, service.name]));
  const update = async (rule: AvailabilityRule) => {
    setSaving(rule.id);
    try { await onUpdate(rule); } finally { setSaving(null); }
  };
  return (
    <div className="view-stack">
      <section className="page-intro"><div><h2>Рабочие интервалы</h2><p>Агент предложит пациентам только разрешённое здесь время.</p></div><span className="safety-note"><ShieldCheck />Двойная запись заблокирована</span></section>
      <section className="panel schedule-panel">
        {data.availability.map((rule) => (
          <div className={`schedule-row ${rule.enabled ? "" : "disabled"}`} key={rule.id}>
            <label className="switch-control">
              <input type="checkbox" checked={rule.enabled} onChange={(event) => void update({ ...rule, enabled: event.target.checked })} />
              <span aria-hidden="true" /><b>{weekdayNames[rule.dayOfWeek]}</b>
            </label>
            <div className="time-fields">
              <label><span>Начало</span><input type="time" value={rule.startTime} disabled={!rule.enabled} onChange={(event) => void update({ ...rule, startTime: event.target.value })} /></label>
              <span className="time-divider">—</span>
              <label><span>Конец</span><input type="time" value={rule.endTime} disabled={!rule.enabled} onChange={(event) => void update({ ...rule, endTime: event.target.value })} /></label>
              <label><span>Перерыв</span><input type="time" value={rule.breakStart ?? ""} disabled={!rule.enabled} onChange={(event) => void update({ ...rule, breakStart: event.target.value || null })} /></label>
              <span className="time-divider">—</span>
              <label><span className="visually-hidden">Конец перерыва</span><input type="time" value={rule.breakEnd ?? ""} disabled={!rule.enabled} onChange={(event) => void update({ ...rule, breakEnd: event.target.value || null })} /></label>
            </div>
            <span className="save-state">{saving === rule.id ? "Сохраняем…" : rule.enabled ? "Рабочий день" : "Выходной"}</span>
          </div>
        ))}
      </section>
      <section className="panel appointment-directory">
        <div className="panel-header appointment-directory-head">
          <div>
            <h3>Записи пациентов</h3>
            <p>Клиент, контакт, услуга и внутренняя заметка</p>
          </div>
          <div className="view-toggle" role="group" aria-label="Вид записей">
            <button
              className={appointmentView === "table" ? "active" : ""}
              aria-pressed={appointmentView === "table"}
              onClick={() => setAppointmentView("table")}
            >
              <Table2 aria-hidden="true" />Таблица
            </button>
            <button
              className={appointmentView === "list" ? "active" : ""}
              aria-pressed={appointmentView === "list"}
              onClick={() => setAppointmentView("list")}
            >
              <List aria-hidden="true" />Список
            </button>
          </div>
        </div>
        {appointmentView === "table" ? (
          <div className="appointment-table-wrap">
            <table className="appointment-table">
              <thead><tr><th>Дата и время</th><th>Клиент</th><th>Телефон</th><th>Услуга</th><th>Статус</th><th>Источник</th><th>Заметка</th></tr></thead>
              <tbody>
                {data.appointments.map((appointment) => (
                  <tr key={appointment.id}>
                    <td data-label="Дата и время">{formatDate(appointment.startsAt)}</td>
                    <td data-label="Клиент"><strong>{appointment.patientName}</strong></td>
                    <td data-label="Телефон">{appointment.patientPhone}</td>
                    <td data-label="Услуга">{serviceById.get(appointment.serviceId) ?? "Стоматологический приём"}</td>
                    <td data-label="Статус"><span className={`status-pill ${appointment.status === "confirmed" ? "success" : "warning"}`}>{appointment.status === "confirmed" ? "Подтверждена" : appointment.status === "pending" ? "Ожидает" : "Отменена"}</span></td>
                    <td data-label="Источник">{appointment.source === "whatsapp" ? "Агент WhatsApp" : appointment.source === "simulator" ? "Симулятор" : "Администратор"}</td>
                    <td data-label="Заметка">{appointment.notes || "Без заметки"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="appointment-record-list">
            {data.appointments.map((appointment) => (
              <article className="appointment-record" key={appointment.id}>
                <div className="appointment-record-time"><CalendarDays aria-hidden="true" /><strong>{formatDate(appointment.startsAt)}</strong></div>
                <div className="appointment-record-main"><strong>{appointment.patientName}</strong><a href={`tel:${appointment.patientPhone.replace(/\s/g, "")}`}>{appointment.patientPhone}</a><span>{serviceById.get(appointment.serviceId) ?? "Стоматологический приём"}</span></div>
                <div className="appointment-record-note"><span>Заметка</span><p>{appointment.notes || "Без заметки"}</p></div>
                <div className="appointment-record-meta"><span className={`status-pill ${appointment.status === "confirmed" ? "success" : "warning"}`}>{appointment.status === "confirmed" ? "Подтверждена" : appointment.status === "pending" ? "Ожидает" : "Отменена"}</span><small>{appointment.source === "whatsapp" ? "Агент WhatsApp" : appointment.source === "simulator" ? "Симулятор" : "Администратор"}</small></div>
              </article>
            ))}
          </div>
        )}
      </section>
      <section className="info-banner"><CircleAlert /><div><strong>Перед запуском проверьте расписание</strong><p>Сейчас установлены демонстрационные интервалы 09:00–18:00. Замените их на реальные часы мамы.</p></div></section>
    </div>
  );
}

function ServicesView({ services, onUpdate }: { services: DentalService[]; onUpdate: (service: DentalService) => Promise<void> }) {
  return (
    <div className="view-stack">
      <section className="page-intro"><div><h2>Услуги и утверждённые цены</h2><p>Агент не сможет назвать цену, которой нет в этом разделе.</p></div><span className="safety-note"><ShieldCheck />Факты под контролем</span></section>
      <section className="services-grid">
        {services.map((service) => <ServiceCard key={service.id} service={service} onUpdate={onUpdate} />)}
      </section>
    </div>
  );
}

function ServiceCard({ service, onUpdate }: { service: DentalService; onUpdate: (service: DentalService) => Promise<void> }) {
  const [draft, setDraft] = useState(service);
  const [saving, setSaving] = useState(false);
  useEffect(() => setDraft(service), [service]);
  const save = async () => {
    setSaving(true);
    try { await onUpdate(draft); } finally { setSaving(false); }
  };
  return (
    <article className="service-card">
      <div className="service-head"><span className={`service-state ${draft.isActive ? "active" : "inactive"}`}>{draft.isActive ? "Оказывается" : "Не оказывается"}</span><label className="switch-control compact"><input type="checkbox" checked={draft.isActive} onChange={(event) => setDraft({ ...draft, isActive: event.target.checked })} /><span aria-hidden="true" /><b className="visually-hidden">Доступность услуги</b></label></div>
      <label className="field"><span>Название</span><input value={draft.name} onChange={(event) => setDraft({ ...draft, name: event.target.value })} /></label>
      <div className="field-row">
        <label className="field"><span>Цена от, ₸</span><input type="number" value={draft.priceFrom ?? ""} disabled={draft.priceType === "after_exam"} onChange={(event) => setDraft({ ...draft, priceFrom: event.target.value ? Number(event.target.value) : null })} /></label>
        <label className="field"><span>Длительность</span><select value={draft.durationMinutes} onChange={(event) => setDraft({ ...draft, durationMinutes: Number(event.target.value) })}><option value="30">30 минут</option><option value="60">60 минут</option><option value="90">90 минут</option><option value="120">120 минут</option></select></label>
      </div>
      <p className="current-price">Ответ агента: <strong>{formatPrice(draft)}</strong></p>
      {draft.referral ? <div className="referral-box"><UsersRound /><span><strong>{draft.referral.specialistName}</strong>{draft.referral.phone}</span></div> : null}
      <button className="button secondary full" disabled={saving} onClick={() => void save()}><Save />{saving ? "Сохраняем…" : "Сохранить услугу"}</button>
    </article>
  );
}

function ConversationsView({ conversations }: { conversations: Conversation[] }) {
  const [selectedId, setSelectedId] = useState(conversations[0]?.id ?? "");
  const selected = conversations.find((item) => item.id === selectedId) ?? conversations[0];
  return (
    <div className="conversation-layout">
      <section className="conversation-list panel" aria-label="Список диалогов">
        <div className="panel-header"><div><h3>Входящие</h3><p>{conversations.length} диалога в демо</p></div></div>
        {conversations.map((conversation) => (
          <button className={`conversation-item ${selected?.id === conversation.id ? "active" : ""}`} key={conversation.id} onClick={() => setSelectedId(conversation.id)}>
            <span className="avatar small">{conversation.patientName.slice(0, 2).toUpperCase()}</span>
            <span className="conversation-copy"><strong>{conversation.patientName}</strong><small>{conversation.intent}</small></span>
            <span className="conversation-meta"><time>{formatDate(conversation.lastMessageAt).split(", ").at(-1)}</time>{conversation.unreadCount ? <b>{conversation.unreadCount}</b> : null}</span>
          </button>
        ))}
      </section>
      <section className="chat-panel panel">
        {selected ? <><div className="chat-header"><div><span className="avatar small">{selected.patientName.slice(0, 2).toUpperCase()}</span><span><strong>{selected.patientName}</strong><small>{selected.phoneMasked}</small></span></div><StatusPill status={selected.status} /></div>
        {selected.handoffReason ? <div className="handoff-banner"><CircleAlert /><span><strong>Причина передачи</strong>{selected.handoffReason}</span></div> : null}
        <div className="message-thread">{selected.messages.map((message) => <div className={`message ${message.role}`} key={message.id}><span>{message.body}</span><time>{formatDate(message.createdAt).split(", ").at(-1)}</time></div>)}</div>
        <div className="chat-actions"><button className="button primary"><UserRound />Взять диалог</button><span>Отправка из админки будет подключена вместе с номером</span></div></> : <EmptyState text="Выберите диалог" />}
      </section>
    </div>
  );
}

function StatusPill({ status }: { status: Conversation["status"] }) {
  const map = { agent_active: ["Агент отвечает", "success"], waiting_human: ["Нужен человек", "warning"], human_active: ["В работе", "default"], resolved: ["Завершён", "muted"] } as const;
  const [label, tone] = map[status];
  return <span className={`status-pill ${tone}`}>{label}</span>;
}

interface SimulatorMessage { id: string; role: "patient" | "agent"; text: string; reply?: AgentReply }
interface AgentRuntimeStatus { configured: boolean; provider: "openai" | "vercel_gateway" | "fallback"; model: string }

function SimulatorView({ greeting, onActivity }: { greeting: string; onActivity: () => Promise<void> }) {
  const [messages, setMessages] = useState<SimulatorMessage[]>([{ id: "hello", role: "agent", text: greeting }]);
  const [input, setInput] = useState("");
  const [sending, setSending] = useState(false);
  const [runtimeStatus, setRuntimeStatus] = useState<AgentRuntimeStatus | null>(null);
  const conversationId = useMemo(() => `simulator_${Date.now()}`, []);
  useEffect(() => {
    void jsonRequest<AgentRuntimeStatus>("/api/agent/status")
      .then(setRuntimeStatus)
      .catch(() => setRuntimeStatus(null));
  }, []);
  const sendMessage = async (text: string) => {
    const value = text.trim();
    if (!value || sending) return;
    setMessages((current) => [...current, { id: crypto.randomUUID(), role: "patient", text: value }]);
    setInput("");
    setSending(true);
    try {
      const reply = await jsonRequest<AgentReply>("/api/agent", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ message: value, conversationId }) });
      setMessages((current) => [...current, { id: crypto.randomUUID(), role: "agent", text: reply.text, reply }]);
      await onActivity();
    } catch (error) {
      setMessages((current) => [...current, { id: crypto.randomUUID(), role: "agent", text: error instanceof Error ? error.message : "Ошибка ответа" }]);
    } finally { setSending(false); }
  };
  return (
    <div className="simulator-layout">
      <section className="simulator-info">
        <span className="kicker"><Bot />Безопасная песочница</span><h2>Проверьте агента до подключения WhatsApp</h2><p>Сообщения проходят через тот же обработчик, который будет принимать реальные обращения. {runtimeStatus?.configured ? `Подключена ИИ-модель ${runtimeStatus.model}.` : "ИИ-ключ не найден — работает резервная логика."}</p>
        <div className="quick-prompts"><strong>Попробуйте сценарии</strong>{["Вы лечите кариес? Сколько стоит?", "Можно записаться на этой неделе?", "Вы ставите брекеты?", "Сильно болит зуб и опухла щека"].map((prompt) => <button key={prompt} onClick={() => void sendMessage(prompt)}>{prompt}<ChevronRight /></button>)}</div>
      </section>
      <section className="phone-frame" aria-label="Симулятор WhatsApp">
        <header><span className="avatar small"><Bot /></span><span><strong>Семейная стоматология</strong><small>виртуальный администратор</small></span></header>
        <div className="phone-messages">{messages.map((message) => <div key={message.id} className={`phone-message ${message.role}`}><p>{message.text}</p>{message.reply?.slots?.length ? <div className="slot-buttons">{message.reply.slots.map((slot) => <button key={slot.startsAt} onClick={() => void sendMessage(slot.label)}>{slot.label}</button>)}</div> : null}{message.reply ? <small>{message.reply.mode === "ai" ? "ИИ-модель" : "Защищённая логика"}</small> : null}</div>)}{sending ? <div className="typing" aria-label="Агент печатает"><i /><i /><i /></div> : null}</div>
        <form className="phone-input" onSubmit={(event) => { event.preventDefault(); void sendMessage(input); }}><label className="visually-hidden" htmlFor="simulator-input">Сообщение пациента</label><input id="simulator-input" value={input} onChange={(event) => setInput(event.target.value)} placeholder="Введите сообщение пациента" /><button aria-label="Отправить сообщение" disabled={sending || !input.trim()}><Send /></button></form>
      </section>
    </div>
  );
}

function SettingsView({ settings, onSave }: { settings: AgentSettings; onSave: (settings: AgentSettings) => Promise<void> }) {
  const [draft, setDraft] = useState(settings);
  const [saving, setSaving] = useState(false);
  useEffect(() => setDraft(settings), [settings]);
  const save = async () => { setSaving(true); try { await onSave(draft); } finally { setSaving(false); } };
  return (
    <div className="view-stack settings-width">
      <section className="page-intro"><div><h2>Поведение агента</h2><p>Перед реальным запуском оставьте режим черновиков и проверяйте ответы.</p></div></section>
      <section className="panel settings-panel">
        <fieldset><legend>Режим работы</legend><div className="mode-options">{(["draft", "automatic", "paused"] as const).map((mode) => <label className={draft.mode === mode ? "selected" : ""} key={mode}><input type="radio" name="mode" value={mode} checked={draft.mode === mode} onChange={() => setDraft({ ...draft, mode })} />{mode === "draft" ? <Sparkles /> : mode === "automatic" ? <Play /> : <Pause />}<span><strong>{modeLabel(mode)}</strong><small>{mode === "draft" ? "Агент готовит ответ, человек подтверждает" : mode === "automatic" ? "Разрешённые сценарии уходят сразу" : "Все обращения передаются человеку"}</small></span></label>)}</div></fieldset>
        <label className="field"><span>Приветствие</span><textarea rows={3} value={draft.greeting} onChange={(event) => setDraft({ ...draft, greeting: event.target.value })} /><small>Пациент должен понимать, что ему отвечает автоматический помощник.</small></label>
        <label className="field"><span>Ответ при срочном или непонятном обращении</span><textarea rows={4} value={draft.emergencyText} onChange={(event) => setDraft({ ...draft, emergencyText: event.target.value })} /></label>
        <div className="settings-actions"><button className="button primary" disabled={saving} onClick={() => void save()}><Save />{saving ? "Сохраняем…" : "Сохранить настройки"}</button><a className="button secondary" href="/api/export?format=csv"><Download />Экспорт чатов CSV</a></div>
      </section>
    </div>
  );
}

function EmptyState({ text }: { text: string }) {
  return <div className="empty-state"><Check /><p>{text}</p></div>;
}
