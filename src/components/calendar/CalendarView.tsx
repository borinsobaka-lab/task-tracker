// Недельный календарь в духе Google Calendar: шапка «весь день», часовая сетка,
// панель «Без даты». Перетаскивание — useCalendarDrag, элементы — CalendarItems,
// раскладка и подписи — calendarLayout, прогноз повторений — projections.

import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useBoard, useViewActive } from '../../store'
import { CAL_MONTH, getCalDays, getCalPanelOpen, getCalGantt, isMobileViewport, setCalDays, setCalPanelOpen, setCalGantt } from '../../config'
import type { Card, Member } from '../../types'
import type { ViewProps } from '../../viewProps'
import { IcoArrowLeft, IcoArrowRight, IcoCalendar, IcoCalendarSync, IcoSettings } from '../../icons'
import { ActivityZonesModal, zoneLabel } from './ActivityZonesModal'
import { SubHeader } from '../SubHeader'
import { describeRule } from '../../recurrence'
import { addDays, clamp, parseDateKey, fmtDayMonth, fmtWeekday, inBoardFilter, minToTime, startOfWeek, toDateKey } from '../../utils'
import { GanttView } from './GanttView'
import type { GanttHandle } from './GanttView'
import { DAY_MIN, HOUR_H, SNAP, layoutDay, rangeTitle, yToMin } from './calendarLayout'
import { projectRecurring } from './projections'
import { useCalendarDrag } from './useCalendarDrag'
import { CalChip, CalEvent, CalGhost } from './CalendarItems'
import type { CalItemCtx } from './CalendarItems'
import { UnscheduledPanel } from './UnscheduledPanel'
import { MonthView, SubtaskChip } from './MonthView'
import type { CalSubtask } from './MonthView'
import { useHotkeys, KbdHint } from '../../hotkeys'
import { CalendarAccountsModal } from './CalendarAccounts'
import { ExternalEventModal } from './ExternalEventModal'
import { EXT_PREFIX, calendarSyncAvailable, extTiming, extToCard, useExternalEvents } from '../../externalCalendar'
import type { ExtEvent } from '../../externalCalendar'
import './calendar.css'
import { Button, IconButton, Select } from '../../ui'

const TAP_SLOP = 8 // px: больший сдвиг между нажатием и отпусканием — прокрутка, не тап
const HOURS = Array.from({ length: 24 }, (_, h) => h)

/** Возврат из входа Google: ?calendar=google[&calendar_error=…] — открыть окно календарей */
function takeCalendarReturn(): { ok: boolean; text: string } | null {
  const q = new URLSearchParams(location.search)
  if (!q.has('calendar')) return null
  const error = q.get('calendar_error')
  q.delete('calendar')
  q.delete('calendar_error')
  const rest = q.toString()
  history.replaceState(null, '', location.pathname + (rest ? `?${rest}` : '') + location.hash)
  return error ? { ok: false, text: error } : { ok: true, text: 'Google Календарь подключён. Встречи появятся через несколько секунд.' }
}

/** Значение, сохраняемое в настройках браузера */
function usePersisted<T>(get: () => T, set: (v: T) => void): [T, (v: T) => void] {
  const [value, setValue] = useState<T>(get)
  return [value, (v: T) => (set(v), setValue(v))]
}

/** Конец задачи: со временем — начало+длительность; без времени — конец её (последнего) дня */
function cardEndMs(c: Card): number {
  if (c.start) {
    const d = parseDateKey(c.date!)
    const [hh, mm] = c.start.split(':').map(Number)
    return new Date(d.getFullYear(), d.getMonth(), d.getDate(), hh, mm).getTime() + (c.durationMin ?? 60) * 60000
  }
  const e = parseDateKey(c.endDate ?? c.date!)
  return new Date(e.getFullYear(), e.getMonth(), e.getDate(), 23, 59, 59).getTime()
}

const MONTH_FMT = new Intl.DateTimeFormat('ru-RU', { month: 'long', year: 'numeric' })
/** «Декабрь 2026» */
function monthTitle(d: Date): string {
  const s = MONTH_FMT.format(d).replace(/\s*г\.?$/, '')
  return s.charAt(0).toUpperCase() + s.slice(1)
}

/** Отличает тап/клик от прокрутки: запоминает точку нажатия, сверяет при отпускании */
function useTap() {
  const start = useRef<{ x: number; y: number } | null>(null)
  return {
    down(e: React.PointerEvent, ignoreSelector: string) {
      start.current =
        e.button === 0 && !(e.target as HTMLElement).closest(ignoreSelector) ? { x: e.clientX, y: e.clientY } : null
    },
    /** true — это был тап по пустому месту */
    up(e: React.PointerEvent, ignoreSelector: string): boolean {
      const s = start.current
      start.current = null
      if ((e.target as HTMLElement).closest(ignoreSelector)) return false
      return !!s && Math.hypot(e.clientX - s.x, e.clientY - s.y) <= TAP_SLOP
    },
    cancel() {
      start.current = null
    },
  }
}

export function CalendarView({
  memberFilter,
  onMemberFilterChange,
  boardFilter,
  onOpenCard,
  onCreateDraft,
}: ViewProps) {
  const store = useBoard()
  // Сколько дней показывать: 1 / 3 / 7, и режим «Гант» — выбор пользователя
  const [nDays, setNDays] = usePersisted(getCalDays, setCalDays)
  const [gantt, setGantt] = usePersisted(getCalGantt, setCalGantt)
  const ganttRef = useRef<GanttHandle>(null)
  const [anchor, setAnchor] = useState<Date>(() => new Date())
  // На телефоне запоминаем состояние панели «Без даты»; на десктопе всегда открыта.
  const [panelOpen, setPanelOpen] = useState<boolean>(() => (isMobileViewport() ? getCalPanelOpen(false) : true))
  const togglePanel = (open: boolean) => {
    setPanelOpen(open)
    if (isMobileViewport()) setCalPanelOpen(open)
  }
  const [now, setNow] = useState<Date>(() => new Date())
  // Внешние календари (Google, Яндекс): окно подключений и открытая встреча
  const [calReturn] = useState(takeCalendarReturn)
  const [accountsOpen, setAccountsOpen] = useState(!!calReturn)
  const [extOpen, setExtOpen] = useState<ExtEvent | null>(null)
  const syncOn = calendarSyncAvailable()

  const refs = {
    scroll: useRef<HTMLDivElement>(null),
    head: useRef<HTMLDivElement>(null),
    grid: useRef<HTMLDivElement>(null),
    sidebar: useRef<HTMLElement>(null),
    sidebarList: useRef<HTMLDivElement>(null),
  }

  // Красная линия «сейчас» — обновление раз в минуту
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 60_000)
    return () => clearInterval(t)
  }, [])

  // При открытии — автоскролл к 07:30 (до первой отрисовки: без лишней раскладки и прыжка)
  useLayoutEffect(() => {
    if (refs.scroll.current) refs.scroll.current.scrollTop = 7.5 * HOUR_H
  }, [])

  // Начало показываемого диапазона: неделя — с понедельника; иначе — с выбранного дня.
  // Месяц — целые недели, покрывающие месяц выбранного дня.
  const isMonth = nDays === CAL_MONTH && !gantt
  const rangeStart = useMemo(
    () =>
      nDays === CAL_MONTH
        ? startOfWeek(new Date(anchor.getFullYear(), anchor.getMonth(), 1))
        : nDays === 7
          ? startOfWeek(anchor)
          : new Date(anchor.getFullYear(), anchor.getMonth(), anchor.getDate()),
    [anchor, nDays],
  )
  // Телефон: колонка времени впритык к меткам — экономим ширину под события
  const [narrow, setNarrow] = useState(() => window.matchMedia('(max-width: 640px)').matches)
  useEffect(() => {
    const mq = window.matchMedia('(max-width: 640px)')
    const on = () => setNarrow(mq.matches)
    mq.addEventListener('change', on)
    return () => mq.removeEventListener('change', on)
  }, [])
  const gutterW = narrow ? 34 : nDays === 7 ? 56 : 44
  const days = useMemo(() => {
    let n = nDays
    if (nDays === CAL_MONTH) {
      const last = new Date(anchor.getFullYear(), anchor.getMonth() + 1, 0)
      n = Math.ceil((Math.round((last.getTime() - rangeStart.getTime()) / 864e5) + 1) / 7) * 7
    }
    return Array.from({ length: n }, (_, i) => addDays(rangeStart, i))
  }, [rangeStart, nDays, anchor])
  /** Листание: на nDays дней, в месячном виде — на месяц */
  const shift = (dir: -1 | 1) =>
    setAnchor((a) => (nDays === CAL_MONTH ? new Date(a.getFullYear(), a.getMonth() + dir, 1) : addDays(a, dir * nDays)))
  const dayKeys = useMemo(() => days.map(toDateKey), [days])
  const todayKey = toDateKey(now)
  // «Зона сна» текущего пользователя — серые слоты 00:00–это_время
  const sleepUntil = Math.max(0, Math.min(12, store.identity?.sleepUntil ?? 0))
  const zones = store.identity?.activityZones ?? []
  const [zonesOpen, setZonesOpen] = useState(false)
  const nowMin = now.getHours() * 60 + now.getMinutes()

  const drag = useCalendarDrag({
    refs,
    gutterW,
    dayKeys,
    onClick: onOpenCard,
    onSchedule: store.scheduleCard,
  })
  const d = drag.drag

  // ---------- Встречи из Google / Яндекс Календаря ----------

  // Скрытый раздел (открыт другой) внешние календари не опрашивает; при возврате — свежие
  const viewActive = useViewActive()
  const ext = useExternalEvents(days[0], addDays(days[days.length - 1], 1), syncOn && !gantt && viewActive)
  const extById = useMemo(() => new Map(ext.events.map((e) => [EXT_PREFIX + e.id, e])), [ext.events])
  // Свои встречи участника видны без фильтра или при фильтре по нему самому
  const meId = store.identity?.id
  const showExt = memberFilter.size === 0 || (!!meId && memberFilter.has(meId))
  // Отправленные из «Задач» не дублируем: задача и так в календаре
  const extCards = showExt ? ext.events.filter((e) => !(e.cardId && store.card(e.cardId))).map(extToCard) : []

  // Время или название встречи, отправленной из «Задач», поменяли во внешнем
  // календаре позже, чем задачу, — переносим в задачу.
  const pulled = useRef(new Set<string>())
  useEffect(() => {
    for (const e of ext.events) {
      if (!e.extChanged || !e.cardId) continue
      const c = store.card(e.cardId)
      if (!c || c.deleted || !e.updated || Date.parse(e.updated) <= Date.parse(c.updatedAt)) continue
      const key = `${e.id}@${e.updated}`
      if (pulled.current.has(key)) continue
      pulled.current.add(key)
      const t = extTiming(e)
      const title = e.title.replace(/^✓\s*/, '').trim()
      if (title && title !== c.title) store.updateCard(c.id, { title })
      if (t.endDate) {
        if (t.date !== c.date || t.endDate !== c.endDate || c.start) store.updateCard(c.id, { date: t.date, endDate: t.endDate, start: undefined, durationMin: undefined })
      } else if (t.date !== c.date || (t.start ?? null) !== (c.start ?? null) || (t.start && t.durationMin !== (c.durationMin ?? 60)) || c.endDate) {
        store.scheduleCard(c.id, t.date, t.start ?? null, t.durationMin)
      }
    }
  }, [ext.events, store])

  // ---------- Какие карточки и где показывать ----------

  // Просроченная задача: не выполнена, не встреча и не блок, есть дата, и её конец уже прошёл.
  const isOverdue = (c: Card): boolean =>
    !c.id.startsWith('proj:') && !c.id.startsWith(EXT_PREFIX) &&
    !c.done && c.kind !== 'meeting' && c.kind !== 'block' && !!c.date && cardEndMs(c) < now.getTime()

  const memberById = useMemo(() => new Map(store.members.map((m) => [m.id, m])), [store.members])

  // Блок личный (без участников): виден при фильтре по его автору, а фильтр по доскам его не прячет.
  const passesFilter = (c: Card): boolean =>
    c.kind === 'block'
      ? memberFilter.size === 0 || (!!c.createdBy && memberFilter.has(c.createdBy))
      : (memberFilter.size === 0 || c.assigneeIds.some((id) => memberFilter.has(id))) &&
        inBoardFilter(c.boardId, boardFilter)

  // Фильтр по приоритету прячет только задачи — встречи и блоки остаются
  const visibleReal = store.liveCards().filter((c) => passesFilter(c))
  const projection = projectRecurring(visibleReal, store.seriesById, dayKeys, todayKey)
  const visible = [...visibleReal, ...projection.cards, ...extCards]

  // Выполненные задачи в панель «Без даты» не показываем — распределять их по датам не нужно.
  const unscheduled = visible
    .filter((c) => !c.date && !c.done)
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id))

  // Просроченные задачи с прошлых дней закрепляем вверху сегодняшнего дня (в зоне
  // «весь день», без времени) — только когда сегодня в поле зрения.
  const overduePinned = (
    dayKeys.includes(todayKey) ? visible.filter((c) => isOverdue(c) && (c.endDate ?? c.date!) < todayKey) : []
  ).sort((a, b) => (a.date! + (a.start ?? '')).localeCompare(b.date! + (b.start ?? '')))
  const overdueSet = new Set(overduePinned.map((c) => c.id))
  // Задача «на весь день» покрывает день key: без времени и key в [date, endDate].
  const coversDay = (c: Card, key: string): boolean => !c.start && c.date! <= key && (c.endDate ?? c.date!) >= key
  const allDayByDay = dayKeys.map((key) => {
    const own = visible
      .filter((c) => coversDay(c, key) && !overdueSet.has(c.id))
      .sort((a, b) => a.title.localeCompare(b.title, 'ru'))
    return key === todayKey ? [...overduePinned, ...own] : own
  })
  const timedByDay = dayKeys.map((key) => visible.filter((c) => c.date === key && !!c.start && !overdueSet.has(c.id)))

  // Подзадачи со сроком (пункты чек-листа): фильтр участников — по ответственному за
  // пункт, а если его нет — по ответственным задачи. У выполненной задачи не показываем.
  const subtasks: CalSubtask[] = []
  for (const c of store.liveCards()) {
    if (c.done || c.kind === 'block' || !inBoardFilter(c.boardId, boardFilter)) continue
    for (const i of c.checklist) {
      if (!i.date || i.date < dayKeys[0] || i.date > dayKeys[dayKeys.length - 1]) continue
      const who = i.assigneeId ? [i.assigneeId] : c.assigneeIds
      if (memberFilter.size > 0 && !who.some((id) => memberFilter.has(id))) continue
      subtasks.push({ cardId: c.id, itemId: i.id, text: i.text, date: i.date, done: i.done, cardTitle: c.title, assigneeName: i.assigneeId ? memberById.get(i.assigneeId)?.name : undefined })
    }
  }
  const toggleSubtask = (s: CalSubtask) => store.updateChecklistItem(s.cardId, s.itemId, { done: !s.done })
  const subtasksByDay = dayKeys.map((key) => subtasks.filter((s) => s.date === key))
  // Мои отрезки фокуса — тонкая полоска у правого края дня: видно, на что реально ушло время
  const focusByDay = dayKeys.map((key) =>
    store.focusSessions
      .filter((s) => toDateKey(new Date(s.start)) === key)
      .map((s) => {
        const st = new Date(s.start)
        const startMin = st.getHours() * 60 + st.getMinutes()
        const lenMin = Math.max(5, Math.min(DAY_MIN - startMin, Math.round((Date.parse(s.end) - st.getTime()) / 60000)))
        const title = (s.cardId && store.card(s.cardId)?.title.trim()) || s.title || 'Без задачи'
        const hm = (d: Date) => `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
        return { id: s.id, startMin, lenMin, full: !!s.full, label: `Фокус ${hm(st)}–${hm(new Date(s.end))} · ${s.minutes} мин · ${title}` }
      }),
  )

  // Перенос задачи на другой день в месячном виде: время сохраняется, диапазон сдвигается
  const moveToDay = (id: string, key: string) => {
    const c = store.card(id)
    if (!c || c.date === key) return
    if (c.date && c.endDate) {
      const span = Math.round((parseDateKey(c.endDate).getTime() - parseDateKey(c.date).getTime()) / 864e5)
      store.setCardSpan(id, key, toDateKey(addDays(parseDateKey(key), span)))
    } else store.scheduleCard(id, key)
  }

  // Горячие клавиши календаря
  const setMode = (v: number | 'gantt') => {
    if (v === 'gantt') setGantt(true)
    else {
      setGantt(false)
      setNDays(v)
    }
  }
  const goToday = () => (gantt ? ganttRef.current?.scrollToToday() : setAnchor(new Date()))
  useHotkeys(viewActive, {
    KeyT: goToday,
    ArrowLeft: gantt ? undefined : () => shift(-1),
    ArrowRight: gantt ? undefined : () => shift(1),
    KeyD: () => setMode(1),
    KeyW: () => setMode(7),
    KeyM: () => setMode(CAL_MONTH),
    KeyG: () => setMode('gantt'),
  })

  const ctx: CalItemCtx = {
    drag,
    grid: refs.grid,
    assigneesOf: (c) => c.assigneeIds.map((id) => memberById.get(id)).filter((m): m is Member => !!m),
    // Событие личное, вне досок — значок доски не показываем
    boardOf: (c) => (c.kind === 'block' ? undefined : store.tagOf(c)),
    isOverdue,
    projectedTitle: (c, extra = '') => {
      if (!projection.source.has(c.id)) return undefined
      const s = c.seriesId ? store.seriesById(c.seriesId) : undefined
      return `${c.title}${extra}\nПовторение${s ? ` (${describeRule(s.rule)})` : ''}${c.kind === 'block' ? '' : ' — появится, когда выполните текущую'}`
    },
    openProjected: (c) => onOpenCard(projection.source.get(c.id)!),
    onOpenCard,
    toggleDone: (c) => store.setCardDone(c.id, !c.done),
    externalOf: (c) => (c.id.startsWith(EXT_PREFIX) ? extById.get(c.id) : undefined),
    openExternal: setExtOpen,
  }

  const ghostTitle = d?.moved ? store.card(d.source.cardId)?.title ?? '' : ''

  // ---------- Создание карточек одним кликом/тапом ----------

  // Пустой черновик с курсором в поле названия; сразу планируем на дату/время.
  const createCard = (dayIdx: number, startMin: number | null): void => {
    onCreateDraft({ date: dayKeys[dayIdx], start: startMin === null ? null : minToTime(startMin) })
  }
  const tap = useTap()
  const EVENT_SEL = '.cal-event, .cal-ghost'
  const CHIP_SEL = '.cal-chip'
  // Идёт перетаскивание (возможно, с потерей capture) — карточку не создаём
  const onColPointerUp = (dayIdx: number) => (e: React.PointerEvent): void => {
    if (drag.dragRef.current) return tap.cancel()
    if (!tap.up(e, EVENT_SEL) || !refs.grid.current) return
    createCard(dayIdx, clamp(Math.floor(yToMin(refs.grid.current, e.clientY) / SNAP) * SNAP, 0, DAY_MIN - 60))
  }
  const onAllDayPointerUp = (dayIdx: number) => (e: React.PointerEvent): void => {
    if (drag.dragRef.current) return tap.cancel()
    if (tap.up(e, CHIP_SEL)) createCard(dayIdx, null)
  }

  // ---------- Свайп по горизонтали: листать дни (в дополнение к стрелкам) ----------

  const swipeRef = useRef<{ x: number; y: number; ignore: boolean } | null>(null)
  const onCalTouchStart = (e: React.TouchEvent) => {
    if (e.touches.length !== 1) {
      swipeRef.current = null
      return
    }
    const t = e.touches[0]
    // Свайп по событию/чипу/ручке — это перетаскивание, не листание
    const ignore = !!(e.target as HTMLElement).closest('.cal-event, .cal-chip, .cal-side-card, .cal-event-resize')
    swipeRef.current = { x: t.clientX, y: t.clientY, ignore }
  }
  const onCalTouchEnd = (e: React.TouchEvent) => {
    const s = swipeRef.current
    swipeRef.current = null
    const t = e.changedTouches[0]
    if (!s || s.ignore || d || !t) return
    const dx = t.clientX - s.x
    const dy = t.clientY - s.y
    // Явно горизонтальный жест (иначе это вертикальная прокрутка часов)
    if (Math.abs(dx) >= 60 && Math.abs(dx) > Math.abs(dy) * 1.3) shift(dx < 0 ? 1 : -1)
  }

  // ---------- Разметка ----------

  return (
    <div
      className={`cal-root${nDays > 1 ? ' multi-day' : ''}${d?.moved ? ' is-dragging' : ''}`}
      style={{ ['--cal-days' as string]: String(nDays), ['--cal-gutter-w' as string]: `${gutterW}px` }}
    >
      <SubHeader
        className="subheader-board"
        memberFilter={memberFilter}
        onMemberFilterChange={onMemberFilterChange}
      >
        <Button size="sm" className="cal-today-btn" onClick={goToday} aria-label="Сегодня" title="Сегодня (T)">
          {/* Телефон: значок вместо слова — иначе панель не помещается в ширину */}
          <span className="label-wide">Сегодня</span>
          <KbdHint k="T" />
          <span className="label-narrow cal-today-ico" aria-hidden>
            <IcoCalendar size={17} />
          </span>
        </Button>
        <Select
          inline className="cal-view-select"
          value={gantt ? 'gantt' : String(nDays)}
          onChange={(e) => {
            const v = e.target.value
            setMode(v === 'gantt' ? 'gantt' : Number(v))
          }}
          title="Как показывать календарь"
          aria-label="Как показывать календарь"
        >
          <option value="1">День</option>
          <option value="3">3 дня</option>
          <option value="7">Неделя</option>
          <option value={CAL_MONTH}>Месяц</option>
          <option value="gantt">Гант</option>
        </Select>
        {!gantt && (
          <div className="cal-nav">
            <IconButton
              icon={IcoArrowLeft}
              size={20}
              label="Показать предыдущие дни"
              title="Назад"
              className="cal-arrow"
              onClick={() => shift(-1)}
            />
            <h2 className="cal-title">
              {isMonth ? monthTitle(anchor) : days.length === 1 ? fmtDayMonth(rangeStart) : rangeTitle(rangeStart, days[days.length - 1])}
            </h2>
            <IconButton
              icon={IcoArrowRight}
              size={20}
              label="Показать следующие дни"
              title="Вперёд"
              className="cal-arrow"
              onClick={() => shift(1)}
            />
          </div>
        )}
        {syncOn && (
          <Button
            size="sm"
            icon={IcoCalendarSync}
            className={'cal-extcal-btn' + (ext.errors.length ? ' has-error' : '')}
            onClick={() => setAccountsOpen(true)}
            title={ext.errors.length ? ext.errors.map((e) => e.message).join('\n') : 'Google и Яндекс Календарь'}
          >
            <span className="cal-extcal-label">Календари</span>
          </Button>
        )}
        {!isMonth && !gantt && (
          <IconButton
            icon={IcoSettings}
            size={18}
            label="Зоны активности"
            title="Зоны активности: когда ставить рабочие задачи, а когда встречи"
            className={'cal-zones-btn' + (zones.length ? ' active' : '')}
            onClick={() => setZonesOpen(true)}
          />
        )}
      </SubHeader>
      {zonesOpen && <ActivityZonesModal onClose={() => setZonesOpen(false)} />}
      {accountsOpen && <CalendarAccountsModal notice={calReturn} onClose={() => setAccountsOpen(false)} />}
      {extOpen && <ExternalEventModal event={extOpen} onClose={() => setExtOpen(null)} />}

      {gantt ? (
        <GanttView ref={ganttRef} cards={visibleReal} onOpenCard={onOpenCard} />
      ) : isMonth ? (
        <div className="cal-main" onTouchStart={onCalTouchStart} onTouchEnd={onCalTouchEnd}>
          <MonthView
            days={days}
            month={anchor.getMonth()}
            todayKey={todayKey}
            cards={visible.filter((c) => !!c.date)}
            subtasks={subtasks}
            ctx={ctx}
            onCreate={(key) => onCreateDraft({ date: key, start: null })}
            onPickDay={(day) => {
              setAnchor(day)
              setNDays(1)
            }}
            onMove={moveToDay}
            onToggleSubtask={toggleSubtask}
          />
        </div>
      ) : (
        <div className="cal-body">
          <UnscheduledPanel
            ref={refs.sidebar}
            listRef={refs.sidebarList}
            open={panelOpen}
            onToggle={togglePanel}
            cards={unscheduled}
            columns={store.columns}
            boards={store.boards}
            dropHint={!!d?.moved && d.target?.type === 'unschedule'}
            ctx={ctx}
          />

          <div className="cal-main" onTouchStart={onCalTouchStart} onTouchEnd={onCalTouchEnd}>
            <div className="cal-scroll" ref={refs.scroll}>
              <div className="cal-head" ref={refs.head}>
                <div className="cal-head-gutter" />
                {days.map((day, i) => {
                  const dropHere = d?.moved && d.target?.type === 'allday' && d.target.dayIdx === i
                  return (
                    <div key={dayKeys[i]} className={`cal-day-head${dayKeys[i] === todayKey ? ' today' : ''}`}>
                      <div className="cal-day-name">
                        <span className="cal-day-wd">{fmtWeekday(day)}</span>
                        <span className="cal-day-num">{day.getDate()}</span>
                      </div>
                      <div
                        className={`cal-allday${dropHere ? ' drop-hint' : ''}`}
                        onPointerDown={(e) => tap.down(e, CHIP_SEL)}
                        onPointerUp={onAllDayPointerUp(i)}
                        onPointerCancel={tap.cancel}
                        title="Нажмите, чтобы добавить задачу на весь день"
                      >
                        {allDayByDay[i].map((c) => <CalChip key={c.id} card={c} ctx={ctx} />)}
                        {subtasksByDay[i].map((s) => (
                          <SubtaskChip key={s.itemId} s={s} className="cal-chip" onOpen={() => onOpenCard(s.cardId)} onToggle={() => toggleSubtask(s)} />
                        ))}
                        {dropHere && (
                          <div className="cal-chip ghost">
                            <span className="cal-chip-dot" />
                            <span className="cal-chip-title">{ghostTitle}</span>
                          </div>
                        )}
                      </div>
                    </div>
                  )
                })}
              </div>

              <div className="cal-grid" ref={refs.grid}>
                <div className="cal-gutter">
                  {/* Зоны активности — тонкая полоска у правого края шкалы времени */}
                  {zones.map((z, i) => (
                    <div
                      key={i}
                      className={'cal-zone ' + z.kind}
                      data-testid="cal-zone"
                      style={{ top: (z.start / 60) * HOUR_H, height: ((Math.min(z.end, DAY_MIN) - z.start) / 60) * HOUR_H }}
                      title={zoneLabel(z)}
                    />
                  ))}
                  {HOURS.map((h) => (
                    <div key={h} className={`cal-hour-label${h === 0 ? ' first' : ''}`} style={{ top: h * HOUR_H }}>
                      {String(h).padStart(2, '0')}:00
                    </div>
                  ))}
                </div>
                {days.map((_, i) => {
                  const key = dayKeys[i]
                  const t = d?.moved && d.target?.type === 'slot' && d.target.dayIdx === i ? d.target : null
                  return (
                    <div
                      key={key}
                      className={`cal-day-col${key === todayKey ? ' today' : ''}`}
                      onPointerDown={(e) => tap.down(e, EVENT_SEL)}
                      onPointerUp={onColPointerUp(i)}
                      onPointerCancel={tap.cancel}
                    >
                      {sleepUntil > 0 && (
                        <div
                          className="cal-sleep-band"
                          style={{ height: sleepUntil * HOUR_H }}
                          title={`Сон до ${String(sleepUntil).padStart(2, '0')}:00`}
                        />
                      )}
                      {layoutDay(timedByDay[i]).map((ev) => (
                        <CalEvent
                          key={ev.card.id}
                          ev={ev}
                          dayIdx={i}
                          past={key < todayKey || (key === todayKey && ev.startMin + (ev.card.durationMin ?? 60) <= nowMin)}
                          ctx={ctx}
                        />
                      ))}
                      {focusByDay[i].map((f) => (
                        <div
                          key={f.id}
                          className={'cal-focus' + (f.full ? ' full' : '')}
                          style={{ top: (f.startMin / 60) * HOUR_H, height: (f.lenMin / 60) * HOUR_H }}
                          title={f.label}
                          aria-label={f.label}
                          onPointerDown={(e) => e.stopPropagation()}
                        />
                      ))}
                      {t && <CalGhost startMin={t.startMin} durationMin={t.durationMin} title={ghostTitle} />}
                      {key === todayKey && <div className="cal-now" style={{ top: (nowMin / 60) * HOUR_H }} />}
                    </div>
                  )
                })}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
