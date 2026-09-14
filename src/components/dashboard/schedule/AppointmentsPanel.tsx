"use client"

import {
  useEffect,
  useMemo,
  useState,
  type CSSProperties,
} from "react"
import {
  CalendarClock,
  ChevronLeft,
  ChevronRight,
  Maximize2,
  Minimize2,
  Pencil,
  Plus,
  RotateCcw,
  Search,
  SlidersHorizontal,
  X,
} from "lucide-react"
import type {
  Appointment,
  AppointmentStatus,
  AvailabilityException,
  AvailabilityRule,
  ClinicProfile,
  Service,
  ServicePrice,
  StaffMember,
  VacationPeriod,
} from "@/lib/types"
import { Button, IconButton } from "../ui/Button"
import { Field, Select, TextInput } from "../ui/Field"
import { FormMessage } from "../ui/States"
import { useAsyncData } from "../hooks/useAsyncData"
import { apiSend } from "../api"
import {
  APPOINTMENT_SOURCE_LABEL,
  APPOINTMENT_STATUS_LABEL,
  REMINDER_STATUS_LABEL,
} from "../labels"
import {
  formatDateLabel,
  formatDuration,
  formatPrice,
  formatTime,
  localDateKey,
  todayIsoDate,
} from "../format"
import { NewAppointmentForm } from "./NewAppointmentForm"
import styles from "./AppointmentsPanel.module.css"

type ViewMode = "day" | "week"

interface Provider {
  id: string
  name: string
  specialty: string
  initials: string
}

interface ScheduleColumn {
  id: string
  date: string
  provider: Provider
  appointments: Appointment[]
  isToday: boolean
}

interface PositionedAppointment {
  appointment: Appointment
  lane: number
  lanes: number
}

const SLOT_MINUTES = 30
const SLOT_HEIGHT = 64
const APPOINTMENTS_REFRESH_MS = 5_000
const DEFAULT_START = 8 * 60
const DEFAULT_END = 20 * 60
const UNASSIGNED_ID = "__unassigned__"

const longDateFormatter = new Intl.DateTimeFormat("ru-RU", {
  day: "numeric",
  month: "long",
  year: "numeric",
})
// На телефоне год не помещается рядом с кнопками дня, а для расписания он
// почти никогда не нужен: день недели и так стоит строкой ниже.
const shortDateFormatter = new Intl.DateTimeFormat("ru-RU", { day: "numeric", month: "long" })
const weekdayFormatter = new Intl.DateTimeFormat("ru-RU", { weekday: "long" })
const shortWeekdayFormatter = new Intl.DateTimeFormat("ru-RU", { weekday: "short" })
const monthFormatter = new Intl.DateTimeFormat("ru-RU", { month: "long" })

function parseDateKey(value: string): Date {
  const [year, month, day] = value.split("-").map(Number)
  return new Date(year, month - 1, day, 12)
}

function toDateKey(value: Date): string {
  const month = String(value.getMonth() + 1).padStart(2, "0")
  const day = String(value.getDate()).padStart(2, "0")
  return `${value.getFullYear()}-${month}-${day}`
}

function shiftDate(value: string, days: number): string {
  const date = parseDateKey(value)
  date.setDate(date.getDate() + days)
  return toDateKey(date)
}

function startOfWeek(value: string): string {
  const date = parseDateKey(value)
  const mondayOffset = (date.getDay() + 6) % 7
  date.setDate(date.getDate() - mondayOffset)
  return toDateKey(date)
}

function formatWeekRange(start: string, end: string): string {
  const first = parseDateKey(start)
  const last = parseDateKey(end)
  const sameMonth =
    first.getMonth() === last.getMonth() &&
    first.getFullYear() === last.getFullYear()
  if (sameMonth) {
    return `${first.getDate()}–${last.getDate()} ${monthFormatter.format(last)} ${last.getFullYear()}`
  }
  return `${first.getDate()} ${monthFormatter.format(first)} — ${last.getDate()} ${monthFormatter.format(last)} ${last.getFullYear()}`
}

function minutesInDay(iso: string): number {
  const date = new Date(iso)
  return date.getHours() * 60 + date.getMinutes()
}

function pluralAppointments(value: number): string {
  const mod10 = value % 10
  const mod100 = value % 100
  const noun =
    mod10 === 1 && mod100 !== 11
      ? "запись"
      : mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)
        ? "записи"
        : "записей"
  return `${value} ${noun}`
}

function initials(name: string): string {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toLocaleUpperCase("ru-RU"))
    .join("")
}

function providerId(appointment: Appointment): string {
  return appointment.staffId || UNASSIGNED_ID
}

function statusClass(status: AppointmentStatus): string {
  return styles[`status_${status}`]
}

function layoutAppointments(items: Appointment[]): PositionedAppointment[] {
  const positioned = items
    .map((appointment) => ({
      appointment,
      start: minutesInDay(appointment.start),
      end: minutesInDay(appointment.end),
      lane: 0,
      lanes: 1,
    }))
    .sort((left, right) => left.start - right.start || left.end - right.end)

  const groups: typeof positioned[] = []
  let group: typeof positioned = []
  let groupEnd = -1

  for (const item of positioned) {
    if (group.length > 0 && item.start >= groupEnd) {
      groups.push(group)
      group = []
      groupEnd = -1
    }
    group.push(item)
    groupEnd = Math.max(groupEnd, item.end)
  }
  if (group.length > 0) groups.push(group)

  for (const overlapGroup of groups) {
    const laneEnds: number[] = []
    for (const item of overlapGroup) {
      let lane = laneEnds.findIndex((end) => end <= item.start)
      if (lane === -1) {
        lane = laneEnds.length
        laneEnds.push(item.end)
      } else {
        laneEnds[lane] = item.end
      }
      item.lane = lane
    }
    for (const item of overlapGroup) item.lanes = laneEnds.length
  }

  return positioned.map(({ appointment, lane, lanes }) => ({
    appointment,
    lane,
    lanes,
  }))
}

function useIsMobile(): boolean {
  const [isMobile, setIsMobile] = useState(false)

  useEffect(() => {
    const query = window.matchMedia("(max-width: 759px)")
    const update = () => setIsMobile(query.matches)
    update()
    query.addEventListener("change", update)
    return () => query.removeEventListener("change", update)
  }, [])

  return isMobile
}

export function AppointmentsPanel({
  rules: _rules,
  exceptions: _exceptions,
  vacations: _vacations,
}: {
  rules: AvailabilityRule[] | null
  exceptions: AvailabilityException[]
  vacations: VacationPeriod[]
}) {
  const appointmentsState = useAsyncData<Appointment[]>(
    "/api/dashboard/appointments",
    APPOINTMENTS_REFRESH_MS,
  )
  const staffState = useAsyncData<StaffMember[]>("/api/dashboard/staff")
  const servicesState = useAsyncData<Service[]>("/api/dashboard/services")
  const clinicState = useAsyncData<ClinicProfile>("/api/dashboard/clinic")

  const [view, setView] = useState<ViewMode>("day")
  const [date, setDate] = useState(todayIsoDate())
  const [search, setSearch] = useState("")
  const [doctorFilter, setDoctorFilter] = useState("all")
  const [statusFilter, setStatusFilter] = useState<AppointmentStatus | "all">("all")
  const [mobileProvider, setMobileProvider] = useState("")
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [isAdding, setIsAdding] = useState(false)
  const [isFullscreen, setIsFullscreen] = useState(false)
  const [createdMessage, setCreatedMessage] = useState(false)
  const [hasScrolledGrid, setHasScrolledGrid] = useState(false)
  // На телефоне поиск и фильтры свёрнуты: развёрнутые, они занимали почти весь
  // первый экран, и под сам календарь оставалось полторы строки.
  const [filtersOpen, setFiltersOpen] = useState(false)
  const isMobile = useIsMobile()

  const all = useMemo(
    () => [...(appointmentsState.data ?? [])].sort((a, b) => a.start.localeCompare(b.start)),
    [appointmentsState.data],
  )

  const providers = useMemo<Provider[]>(() => {
    const result = new Map<string, Provider>()
    for (const item of staffState.data ?? []) {
      if (!item.isActive) continue
      const name = [item.lastName, item.firstName].filter(Boolean).join(" ")
      result.set(item.id, {
        id: item.id,
        name,
        specialty: item.specialty || "Специалист",
        initials: initials(name),
      })
    }

    for (const appointment of all) {
      const id = providerId(appointment)
      if (result.has(id)) continue
      const name = appointment.staffName || "Без врача"
      result.set(id, {
        id,
        name,
        specialty: id === UNASSIGNED_ID ? "Общая запись клиники" : "Сотрудник",
        initials: id === UNASSIGNED_ID ? "—" : initials(name),
      })
    }

    if (result.size === 0) {
      result.set(UNASSIGNED_ID, {
        id: UNASSIGNED_ID,
        name: "Без врача",
        specialty: "Общая запись клиники",
        initials: "—",
      })
    }
    return [...result.values()]
  }, [all, staffState.data])

  useEffect(() => {
    if (!providers.some((item) => item.id === mobileProvider)) {
      setMobileProvider(providers[0]?.id ?? "")
    }
  }, [mobileProvider, providers])

  useEffect(() => {
    if (!createdMessage) return
    const timer = window.setTimeout(() => setCreatedMessage(false), 4200)
    return () => window.clearTimeout(timer)
  }, [createdMessage])

  useEffect(() => {
    if (!isFullscreen) return
    const previous = document.body.style.overflow
    document.body.style.overflow = "hidden"
    return () => {
      document.body.style.overflow = previous
    }
  }, [isFullscreen])

  useEffect(() => {
    function closeWithEscape(event: KeyboardEvent) {
      if (event.key !== "Escape") return
      if (isAdding) setIsAdding(false)
      else if (selectedId) setSelectedId(null)
      else if (isFullscreen) setIsFullscreen(false)
    }
    window.addEventListener("keydown", closeWithEscape)
    return () => window.removeEventListener("keydown", closeWithEscape)
  }, [isAdding, isFullscreen, selectedId])

  const displayedDates = useMemo(() => {
    if (view === "day") return [date]
    const monday = startOfWeek(date)
    return Array.from({ length: 7 }, (_, index) => shiftDate(monday, index))
  }, [date, view])

  const filtered = useMemo(() => {
    const dateSet = new Set(displayedDates)
    const query = search.trim().toLocaleLowerCase("ru-RU")
    return all.filter((appointment) => {
      if (!dateSet.has(localDateKey(appointment.start))) return false
      if (statusFilter !== "all" && appointment.status !== statusFilter) return false
      if (
        query &&
        ![
          appointment.patientName,
          appointment.patientPhone,
          appointment.serviceName,
          appointment.staffName ?? "",
        ]
          .join(" ")
          .toLocaleLowerCase("ru-RU")
          .includes(query)
      ) {
        return false
      }
      return true
    })
  }, [all, displayedDates, search, statusFilter])

  const weekProvider =
    doctorFilter !== "all"
      ? doctorFilter
      : mobileProvider || providers[0]?.id || UNASSIGNED_ID

  const visibleProviders =
    view === "week"
      ? providers.filter((item) => item.id === weekProvider)
      : doctorFilter !== "all"
        ? providers.filter((item) => item.id === doctorFilter)
        : isMobile
          ? providers.filter((item) => item.id === mobileProvider)
          : providers

  const columns = useMemo<ScheduleColumn[]>(() => {
    if (view === "week") {
      const provider = visibleProviders[0] ?? providers[0]
      if (!provider) return []
      return displayedDates.map((columnDate) => ({
        id: `${provider.id}-${columnDate}`,
        date: columnDate,
        provider,
        appointments: filtered.filter(
          (appointment) =>
            providerId(appointment) === provider.id &&
            localDateKey(appointment.start) === columnDate,
        ),
        isToday: columnDate === todayIsoDate(),
      }))
    }

    return visibleProviders.map((provider) => ({
      id: provider.id,
      date,
      provider,
      appointments: filtered.filter(
        (appointment) =>
          providerId(appointment) === provider.id &&
          localDateKey(appointment.start) === date,
      ),
      isToday: date === todayIsoDate(),
    }))
  }, [date, displayedDates, filtered, providers, view, visibleProviders])

  const boardAppointments = columns.flatMap((column) => column.appointments)
  const startMinute = Math.max(
    0,
    Math.floor(
      Math.min(DEFAULT_START, ...boardAppointments.map((item) => minutesInDay(item.start))) /
        SLOT_MINUTES,
    ) * SLOT_MINUTES,
  )
  const endMinute = Math.min(
    24 * 60,
    Math.ceil(
      Math.max(DEFAULT_END, ...boardAppointments.map((item) => minutesInDay(item.end))) /
        SLOT_MINUTES,
    ) * SLOT_MINUTES,
  )
  const rows = Array.from(
    { length: Math.max(1, (endMinute - startMinute) / SLOT_MINUTES) },
    (_, index) => startMinute + index * SLOT_MINUTES,
  )
  const gridHeight = rows.length * SLOT_HEIGHT
  const now = new Date()
  const nowMinute = now.getHours() * 60 + now.getMinutes()
  const today = todayIsoDate()
  const showNow =
    displayedDates.includes(today) && nowMinute >= startMinute && nowMinute <= endMinute
  const nowTop = ((nowMinute - startMinute) / SLOT_MINUTES) * SLOT_HEIGHT
  const selected = all.find((item) => item.id === selectedId) ?? null
  const loadError = appointmentsState.error ?? staffState.error
  const isLoading =
    (appointmentsState.isLoading && !appointmentsState.data) ||
    (staffState.isLoading && !staffState.data)

  function navigate(direction: -1 | 1) {
    setDate((current) => shiftDate(current, direction * (view === "week" ? 7 : 1)))
    setSelectedId(null)
  }

  function updateAppointment(updated: Appointment) {
    appointmentsState.replace(
      (appointmentsState.data ?? []).map((item) =>
        item.id === updated.id ? updated : item,
      ),
    )
  }

  function addAppointment(created: Appointment) {
    appointmentsState.replace([...(appointmentsState.data ?? []), created])
    setDate(localDateKey(created.start))
    setView("day")
    setIsAdding(false)
    setCreatedMessage(true)
    setSelectedId(created.id)
  }

  function resetFilters() {
    setSearch("")
    setDoctorFilter("all")
    setStatusFilter("all")
    setSelectedId(null)
  }

  const activeFilters =
    (search.trim() ? 1 : 0) + (doctorFilter !== "all" ? 1 : 0) + (statusFilter !== "all" ? 1 : 0)

  const dateLabel =
    view === "day"
      ? (isMobile ? shortDateFormatter : longDateFormatter).format(parseDateKey(date))
      : formatWeekRange(displayedDates[0], displayedDates.at(-1) ?? date)
  const dateSub =
    view === "day"
      ? `${weekdayFormatter.format(parseDateKey(date))}${date === today ? " · сегодня" : ""}`
      : visibleProviders[0]?.name ?? "Все врачи"

  return (
    <section
      className={`${styles.board} ${isFullscreen ? styles.fullscreen : ""}`}
      aria-label="Сетка записей пациентов"
    >
      <div className={styles.toolbar}>
        <div className={styles.dateNavigation}>
          <IconButton
            label={view === "day" ? "Предыдущий день" : "Предыдущая неделя"}
            icon={<ChevronLeft size={18} aria-hidden="true" />}
            onClick={() => navigate(-1)}
          />
          <button
            type="button"
            className={styles.todayButton}
            onClick={() => {
              setDate(today)
              setSelectedId(null)
            }}
          >
            Сегодня
          </button>
          <IconButton
            label={view === "day" ? "Следующий день" : "Следующая неделя"}
            icon={<ChevronRight size={18} aria-hidden="true" />}
            onClick={() => navigate(1)}
          />
        </div>

        <div className={styles.dateTitle} aria-live="polite">
          <strong>{dateLabel}</strong>
          <span>{dateSub}</span>
        </div>

        <div className={styles.segmented} role="group" aria-label="Период расписания">
          <button
            type="button"
            className={view === "day" ? styles.segmentActive : styles.segment}
            aria-pressed={view === "day"}
            onClick={() => setView("day")}
          >
            День
          </button>
          <button
            type="button"
            className={view === "week" ? styles.segmentActive : styles.segment}
            aria-pressed={view === "week"}
            onClick={() => {
              setView("week")
              if (doctorFilter === "all") {
                setDoctorFilter(mobileProvider || providers[0]?.id || "all")
              }
            }}
          >
            Неделя
          </button>
        </div>

        <div className={styles.toolbarSpacer} />

        <button
          type="button"
          className={`${styles.filterToggle} ${filtersOpen ? styles.filterToggleOpen : ""}`}
          aria-expanded={filtersOpen}
          aria-controls="schedule-filters"
          aria-label={
            activeFilters
              ? `Поиск и фильтры, активно: ${activeFilters}`
              : "Поиск и фильтры"
          }
          title="Поиск и фильтры"
          onClick={() => setFiltersOpen((current) => !current)}
        >
          <SlidersHorizontal size={18} aria-hidden="true" />
          {activeFilters ? (
            <span className={styles.filterCount} aria-hidden="true">
              {activeFilters}
            </span>
          ) : null}
        </button>

        <div
          id="schedule-filters"
          className={`${styles.filters} ${filtersOpen ? styles.filtersOpen : ""}`}
        >
        <label className={styles.searchField}>
          <span className="visually-hidden">Поиск пациента</span>
          <Search size={16} aria-hidden="true" />
          <input
            type="search"
            value={search}
            placeholder="Поиск пациента"
            onChange={(event) => setSearch(event.target.value)}
          />
        </label>

        <label className={styles.compactField}>
          <span className="visually-hidden">Фильтр по врачу</span>
          <select
            value={doctorFilter}
            onChange={(event) => {
              setDoctorFilter(event.target.value)
              if (event.target.value !== "all") setMobileProvider(event.target.value)
              setSelectedId(null)
            }}
          >
            <option value="all">Все врачи</option>
            {providers.map((provider) => (
              <option key={provider.id} value={provider.id}>
                {provider.name}
              </option>
            ))}
          </select>
        </label>

        <label className={styles.compactField}>
          <span className="visually-hidden">Фильтр по статусу</span>
          <select
            value={statusFilter}
            onChange={(event) => {
              setStatusFilter(event.target.value as AppointmentStatus | "all")
              setSelectedId(null)
            }}
          >
            <option value="all">Все статусы</option>
            {(Object.keys(APPOINTMENT_STATUS_LABEL) as AppointmentStatus[]).map(
              (status) => (
                <option key={status} value={status}>
                  {APPOINTMENT_STATUS_LABEL[status]}
                </option>
              ),
            )}
          </select>
        </label>
        </div>

        <Button
          variant="primary"
          icon={<Plus size={18} aria-hidden="true" />}
          className={styles.addButton}
          onClick={() => setIsAdding(true)}
        >
          Новая запись
        </Button>

        <IconButton
          label={isFullscreen ? "Свернуть расписание" : "Развернуть расписание"}
          className={styles.fullscreenButton}
          icon={
            isFullscreen ? (
              <Minimize2 size={18} aria-hidden="true" />
            ) : (
              <Maximize2 size={18} aria-hidden="true" />
            )
          }
          onClick={() => setIsFullscreen((current) => !current)}
        />
      </div>

      {/* С одним врачом переключать нечего, а строка чипа отнимала место у сетки. */}
      {isMobile && view === "day" && providers.length > 1 ? (
        <div className={styles.providerChips} aria-label="Выбор врача">
          {providers.map((provider) => (
            <button
              key={provider.id}
              type="button"
              className={provider.id === mobileProvider ? styles.providerChipActive : styles.providerChip}
              aria-pressed={provider.id === mobileProvider}
              onClick={() => {
                setMobileProvider(provider.id)
                setDoctorFilter("all")
                setSelectedId(null)
              }}
            >
              {provider.initials} · {provider.specialty}
            </button>
          ))}
        </div>
      ) : null}

      <div className={styles.scheduleArea}>
        <div className={styles.gridPane}>
          {isLoading ? <ScheduleSkeleton /> : null}

          {loadError && !isLoading ? (
            <BoardState
              tone="error"
              title="Не удалось загрузить расписание"
              description={loadError}
              actionLabel="Повторить"
              onAction={() => {
                appointmentsState.reload()
                staffState.reload()
              }}
            />
          ) : null}

          {!isLoading && !loadError && boardAppointments.length === 0 ? (
            <BoardState
              tone="empty"
              title="Записей нет"
              description={
                search || doctorFilter !== "all" || statusFilter !== "all"
                  ? "Под текущие фильтры ничего не подходит. Сбросьте фильтры или измените запрос."
                  : "На выбранный период приёмов не запланировано. Можно создать запись или открыть другую дату."
              }
              actionLabel={
                search || doctorFilter !== "all" || statusFilter !== "all"
                  ? "Сбросить фильтры"
                  : "Создать запись"
              }
              onAction={
                search || doctorFilter !== "all" || statusFilter !== "all"
                  ? resetFilters
                  : () => setIsAdding(true)
              }
            />
          ) : null}

          {!isLoading && !loadError && boardAppointments.length > 0 ? (
            <>
              <div
                className={styles.gridScroll}
                onScroll={() => setHasScrolledGrid(true)}
              >
                <div
                className={styles.scheduleGrid}
                role="grid"
                aria-label={`Расписание: ${dateLabel}`}
                style={
                  {
                    gridTemplateColumns: `72px repeat(${columns.length}, minmax(${view === "week" ? 190 : 232}px, 1fr))`,
                    gridTemplateRows: `auto ${gridHeight}px`,
                  } as CSSProperties
                }
              >
                <div className={styles.corner}>
                  <span>Время</span>
                </div>

                {columns.map((column) => (
                  <div
                    className={`${styles.columnHeader} ${column.isToday ? styles.todayColumnHeader : ""}`}
                    role="columnheader"
                    key={`header-${column.id}`}
                  >
                    <div className={view === "week" ? styles.dayAvatar : styles.avatar}>
                      {view === "week"
                        ? parseDateKey(column.date).getDate()
                        : column.provider.initials}
                    </div>
                    <div className={styles.providerName}>
                      <strong>
                        {view === "week"
                          ? `${shortWeekdayFormatter.format(parseDateKey(column.date))}, ${formatDateLabel(column.date).split(",")[0]}`
                          : column.provider.name}
                      </strong>
                      <span>
                        {view === "week" ? column.provider.name : column.provider.specialty}
                      </span>
                    </div>
                    <span className={styles.columnCount}>
                      {column.appointments.length ? `${column.appointments.length} зап.` : "—"}
                    </span>
                  </div>
                ))}

                <div className={styles.timeColumn} style={{ height: gridHeight }}>
                  {rows.map((minute) => (
                    <div
                      className={minute % 60 === 0 ? styles.timeRowHour : styles.timeRow}
                      key={minute}
                    >
                      <span>{`${String(Math.floor(minute / 60)).padStart(2, "0")}:${String(
                        minute % 60,
                      ).padStart(2, "0")}`}</span>
                    </div>
                  ))}
                  {showNow ? (
                    <span className={styles.nowChip} style={{ top: nowTop - 9 }}>
                      {String(now.getHours()).padStart(2, "0")}:
                      {String(now.getMinutes()).padStart(2, "0")}
                    </span>
                  ) : null}
                </div>

                {columns.map((column) => (
                  <div
                    className={styles.columnBody}
                    role="gridcell"
                    key={`body-${column.id}`}
                    style={{ height: gridHeight }}
                  >
                    {rows.map((minute) => (
                      <div
                        className={minute % 60 === 0 ? styles.gridRowHour : styles.gridRow}
                        key={minute}
                      />
                    ))}
                    {showNow && column.date === today ? (
                      <div className={styles.nowLine} style={{ top: nowTop }} aria-hidden="true" />
                    ) : null}
                    {layoutAppointments(column.appointments).map((item, index) => (
                      <AppointmentCard
                        key={item.appointment.id}
                        item={item}
                        startMinute={startMinute}
                        selected={selectedId === item.appointment.id}
                        delay={Math.min(index, 8) * 35}
                        onSelect={() =>
                          setSelectedId((current) =>
                            current === item.appointment.id ? null : item.appointment.id,
                          )
                        }
                      />
                    ))}
                  </div>
                ))}
                </div>
              </div>
              {!hasScrolledGrid ? (
                <div className={styles.scrollCue} aria-hidden="true">
                  <span>Прокручивайте сетку</span>
                  <strong>↓</strong>
                  <strong>→</strong>
                </div>
              ) : null}
            </>
          ) : null}
        </div>

        {selected ? (
          <AppointmentDetails
            key={selected.id}
            appointment={selected}
            services={servicesState.data ?? []}
            staff={staffState.data ?? []}
            clinic={clinicState.data}
            onClose={() => setSelectedId(null)}
            onSaved={updateAppointment}
            onRescheduled={(updated) => {
              updateAppointment(updated)
              setDate(localDateKey(updated.start))
              setView("day")
            }}
          />
        ) : null}
      </div>

      <footer className={styles.legend}>
        <span className={styles.legendLabel}>Легенда:</span>
        {(Object.keys(APPOINTMENT_STATUS_LABEL) as AppointmentStatus[]).map((status) => (
          <span className={styles.legendItem} key={status}>
            <i className={statusClass(status)} aria-hidden="true" />
            {APPOINTMENT_STATUS_LABEL[status]}
          </span>
        ))}
        <span className={styles.autoUpdate} role="status">
          <i aria-hidden="true" />
          Автообновление каждые 5 секунд
        </span>
        <span className={styles.legendHint}>
          Показано: {pluralAppointments(boardAppointments.length)} · Клик по карточке — детали
        </span>
      </footer>

      {isAdding ? (
        <div
          className={styles.modalBackdrop}
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) setIsAdding(false)
          }}
        >
          <div
            className={styles.modal}
            role="dialog"
            aria-modal="true"
            aria-labelledby="new-appointment-title"
          >
            <div className={styles.modalHeader}>
              <div>
                <h3 id="new-appointment-title">Новая запись</h3>
                <p>Добавьте приём вручную — он сразу займёт время в календаре.</p>
              </div>
              <IconButton
                label="Закрыть форму"
                icon={<X size={19} aria-hidden="true" />}
                onClick={() => setIsAdding(false)}
              />
            </div>
            <NewAppointmentForm
              defaultDate={date}
              onCreated={addAppointment}
              onCancel={() => setIsAdding(false)}
            />
          </div>
        </div>
      ) : null}

      {createdMessage ? (
        <div className={styles.toast} role="status">
          Запись создана и появилась в расписании.
        </div>
      ) : null}
    </section>
  )
}

function AppointmentCard({
  item,
  startMinute,
  selected,
  delay,
  onSelect,
}: {
  item: PositionedAppointment
  startMinute: number
  selected: boolean
  delay: number
  onSelect: () => void
}) {
  const { appointment, lane, lanes } = item
  const start = minutesInDay(appointment.start)
  const end = minutesInDay(appointment.end)
  const top = ((start - startMinute) / SLOT_MINUTES) * SLOT_HEIGHT
  const height = Math.max(34, ((end - start) / SLOT_MINUTES) * SLOT_HEIGHT - 6)
  const width = 100 / lanes
  const compact = height < 72
  const roomy = height >= 122

  return (
    <button
      type="button"
      className={`${styles.appointmentCard} ${statusClass(appointment.status)} ${
        selected ? styles.appointmentSelected : ""
      } ${appointment.status === "cancelled" ? styles.appointmentCancelled : ""}`}
      style={
        {
          top,
          height,
          left: `calc(${lane * width}% + 4px)`,
          width: `calc(${width}% - 8px)`,
          "--card-delay": `${delay}ms`,
        } as CSSProperties
      }
      aria-label={`${formatTime(appointment.start)}–${formatTime(appointment.end)}, пациент ${appointment.patientName}, ${appointment.serviceName}, ${APPOINTMENT_STATUS_LABEL[appointment.status]}`}
      aria-pressed={selected}
      onClick={onSelect}
    >
      <span className={styles.cardHead}>
        <strong>
          {formatTime(appointment.start)}–{formatTime(appointment.end)}
        </strong>
        <i aria-hidden="true" />
        {compact ? <em>{APPOINTMENT_STATUS_LABEL[appointment.status]}</em> : null}
      </span>
      {/*
        Первым после времени идёт пациент: администратор ищет в календаре «кто
        записан», а услуга у нескольких приёмов подряд часто одна и та же. В
        короткой карточке услуга дописывается в ту же строку.
      */}
      <span className={`${styles.cardTitle} ${compact ? styles.cardTitleCompact : ""}`}>
        {appointment.patientName}
        {compact ? (
          <span className={styles.cardTitleService}> · {appointment.serviceName}</span>
        ) : null}
      </span>
      {!compact ? (
        <span className={styles.cardMeta}>
          <span>{appointment.serviceName}</span>
          <em>{APPOINTMENT_STATUS_LABEL[appointment.status]}</em>
        </span>
      ) : null}
      {roomy && appointment.staffName ? (
        <span className={styles.cardDoctor}>{appointment.staffName}</span>
      ) : null}
    </button>
  )
}

function AppointmentDetails({
  appointment,
  services,
  staff,
  clinic,
  onClose,
  onSaved,
  onRescheduled,
}: {
  appointment: Appointment
  services: Service[]
  staff: StaffMember[]
  clinic: ClinicProfile | null
  onClose: () => void
  onSaved: (appointment: Appointment) => void
  onRescheduled: (appointment: Appointment) => void
}) {
  const [mode, setMode] = useState<"idle" | "note" | "reschedule">("idle")
  const [note, setNote] = useState(appointment.notes ?? "")
  const [date, setDate] = useState(localDateKey(appointment.start))
  const [time, setTime] = useState(formatTime(appointment.start))
  const [staffId, setStaffId] = useState(appointment.staffId ?? "")
  const [isSaving, setIsSaving] = useState(false)
  const [confirmCancel, setConfirmCancel] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const service = services.find((item) => item.id === appointment.serviceId)
  const provider = staff.find((item) => item.id === appointment.staffId)
  const override = provider?.services.find(
    (item) => item.serviceId === appointment.serviceId,
  )
  const price: ServicePrice | null =
    clinic?.pricingMode === "per_staff" && override?.price
      ? override.price
      : service?.price ?? null
  const duration = Math.max(
    0,
    Math.round(
      (new Date(appointment.end).getTime() - new Date(appointment.start).getTime()) /
        60_000,
    ),
  )
  const canChangeTime =
    appointment.status !== "cancelled" && appointment.status !== "completed"

  async function saveNote() {
    setIsSaving(true)
    setError(null)
    try {
      const updated = await apiSend<Appointment>(
        `/api/dashboard/appointments/${appointment.id}`,
        "PATCH",
        { notes: note.trim() || null },
      )
      onSaved(updated)
      setMode("idle")
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Не удалось сохранить заметку.")
    } finally {
      setIsSaving(false)
    }
  }

  async function reschedule() {
    setIsSaving(true)
    setError(null)
    try {
      const updated = await apiSend<Appointment>(
        `/api/dashboard/appointments/${appointment.id}`,
        "PATCH",
        { date, time, staffId: staffId || null },
      )
      onRescheduled(updated)
      setMode("idle")
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Не удалось перенести запись.")
    } finally {
      setIsSaving(false)
    }
  }

  async function cancelAppointment() {
    setIsSaving(true)
    setError(null)
    try {
      const updated = await apiSend<Appointment>(
        `/api/dashboard/appointments/${appointment.id}`,
        "PATCH",
        { status: "cancelled" },
      )
      onSaved(updated)
      setConfirmCancel(false)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Не удалось отменить запись.")
    } finally {
      setIsSaving(false)
    }
  }

  return (
    <aside className={styles.details} aria-label={`Запись ${appointment.patientName}`}>
      <div className={styles.detailsHeader}>
        <div>
          <span>{formatDateLabel(localDateKey(appointment.start))}</span>
          <strong>
            {formatTime(appointment.start)}–{formatTime(appointment.end)}
          </strong>
        </div>
        <IconButton
          label="Закрыть детали записи"
          icon={<X size={19} aria-hidden="true" />}
          onClick={onClose}
        />
      </div>

      <div className={styles.detailsBody}>
        <div className={styles.detailsTitle}>
          <h3>{appointment.serviceName}</h3>
          <span className={`${styles.detailBadge} ${statusClass(appointment.status)}`}>
            {APPOINTMENT_STATUS_LABEL[appointment.status]}
          </span>
        </div>

        <dl className={styles.detailsList}>
          <div>
            <dt>Пациент</dt>
            <dd>{appointment.patientName}</dd>
          </div>
          <div>
            <dt>Телефон</dt>
            <dd>
              <a href={`tel:${appointment.patientPhone.replace(/[^\d+]/g, "")}`}>
                {appointment.patientPhone}
              </a>
            </dd>
          </div>
          <div>
            <dt>Врач</dt>
            <dd>{appointment.staffName || "Без врача"}</dd>
          </div>
          {provider?.specialty ? (
            <div>
              <dt>Специализация</dt>
              <dd>{provider.specialty}</dd>
            </div>
          ) : null}
          <div>
            <dt>Длительность</dt>
            <dd>{formatDuration(duration)}</dd>
          </div>
          <div>
            <dt>Стоимость</dt>
            <dd>{price ? formatPrice(price) : "Цена не указана"}</dd>
          </div>
          <div>
            <dt>Источник</dt>
            <dd>{APPOINTMENT_SOURCE_LABEL[appointment.source]}</dd>
          </div>
          <div>
            <dt>Напоминание</dt>
            <dd>
              {appointment.reminderStatus
                ? REMINDER_STATUS_LABEL[appointment.reminderStatus]
                : "Нет данных"}
            </dd>
          </div>
        </dl>

        {mode === "note" ? (
          <div className={styles.inlineForm}>
            <Field label="Заметка администратора" htmlFor={`details-note-${appointment.id}`}>
              <textarea
                id={`details-note-${appointment.id}`}
                rows={4}
                maxLength={2000}
                value={note}
                autoFocus
                onChange={(event) => setNote(event.target.value)}
              />
            </Field>
            <div className={styles.inlineActions}>
              <Button variant="primary" isBusy={isSaving} onClick={saveNote}>
                Сохранить
              </Button>
              <Button variant="ghost" disabled={isSaving} onClick={() => setMode("idle")}>
                Отмена
              </Button>
            </div>
          </div>
        ) : null}

        {mode === "reschedule" ? (
          <div className={styles.inlineForm}>
            <Field label="Новая дата" htmlFor={`move-date-${appointment.id}`}>
              <TextInput
                id={`move-date-${appointment.id}`}
                type="date"
                value={date}
                onChange={(event) => setDate(event.target.value)}
              />
            </Field>
            <Field label="Новое время" htmlFor={`move-time-${appointment.id}`}>
              <TextInput
                id={`move-time-${appointment.id}`}
                type="time"
                step={900}
                value={time}
                onChange={(event) => setTime(event.target.value)}
              />
            </Field>
            <Field label="Врач" htmlFor={`move-staff-${appointment.id}`}>
              <Select
                id={`move-staff-${appointment.id}`}
                value={staffId}
                onChange={(event) => setStaffId(event.target.value)}
              >
                <option value="">Без врача</option>
                {staff
                  .filter((item) => item.isActive)
                  .map((item) => (
                    <option key={item.id} value={item.id}>
                      {[item.lastName, item.firstName].filter(Boolean).join(" ")}
                      {item.specialty ? ` — ${item.specialty}` : ""}
                    </option>
                  ))}
              </Select>
            </Field>
            <div className={styles.inlineActions}>
              <Button
                variant="primary"
                isBusy={isSaving}
                disabled={!date || !time}
                onClick={reschedule}
              >
                Перенести запись
              </Button>
              <Button variant="ghost" disabled={isSaving} onClick={() => setMode("idle")}>
                Отмена
              </Button>
            </div>
          </div>
        ) : null}

        {mode === "idle" ? (
          <div className={styles.noteBox}>
            {appointment.notes || "Напоминание настроено. Заметок администратора нет."}
          </div>
        ) : null}

        {error ? <FormMessage tone="danger">{error}</FormMessage> : null}

        {confirmCancel ? (
          <div className={styles.cancelConfirm} role="alert">
            <p>Отменить запись? Время снова станет доступно для пациентов.</p>
            <div className={styles.inlineActions}>
              <Button variant="danger" isBusy={isSaving} onClick={cancelAppointment}>
                Да, отменить
              </Button>
              <Button
                variant="ghost"
                disabled={isSaving}
                onClick={() => setConfirmCancel(false)}
              >
                Оставить
              </Button>
            </div>
          </div>
        ) : null}

        {!confirmCancel && mode === "idle" ? (
          <div className={styles.detailsActions}>
            <Button
              variant="primary"
              icon={<Pencil size={16} aria-hidden="true" />}
              onClick={() => setMode("note")}
            >
              Изменить
            </Button>
            {canChangeTime ? (
              <Button onClick={() => setMode("reschedule")}>Перенести</Button>
            ) : null}
            {canChangeTime ? (
              <Button variant="danger" onClick={() => setConfirmCancel(true)}>
                Отменить
              </Button>
            ) : null}
          </div>
        ) : null}
      </div>
    </aside>
  )
}

function ScheduleSkeleton() {
  return (
    <div className={styles.skeleton} aria-live="polite" aria-busy="true">
      <span />
      <span />
      <span />
      <span />
      <p>Загружаем расписание…</p>
    </div>
  )
}

function BoardState({
  tone,
  title,
  description,
  actionLabel,
  onAction,
}: {
  tone: "empty" | "error"
  title: string
  description: string
  actionLabel: string
  onAction: () => void
}) {
  return (
    <div className={styles.boardState} role={tone === "error" ? "alert" : undefined}>
      <div className={tone === "error" ? styles.stateIconError : styles.stateIcon}>
        {tone === "error" ? "!" : <CalendarClock size={21} aria-hidden="true" />}
      </div>
      <h3>{title}</h3>
      <p>{description}</p>
      <Button
        icon={tone === "error" ? <RotateCcw size={17} aria-hidden="true" /> : undefined}
        onClick={onAction}
      >
        {actionLabel}
      </Button>
    </div>
  )
}
