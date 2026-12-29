// Шкала дней — общая для «Ганта» и «Таймлайна»: какие дни показываем, шапка с
// месяцами и числами, сетка, перетаскивание и растягивание полос.

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { ReactNode, RefObject } from 'react'
import type { Card, ID } from '../../types'
import { addDays, parseDateKey, toDateKey } from '../../utils'
import './gantt.css'

export const DAY_W = 46 // ширина колонки-дня, px (уходит в --gantt-day-w)
/** Дальше этого от сегодняшнего дня шкалу не растягиваем (одна задача с годом 2020 сделала бы её бесконечной) */
const MAX_BACK = 90
const MAX_AHEAD = 270
const MIN_DAYS = 14
const WD = ['вс', 'пн', 'вт', 'ср', 'чт', 'пт', 'сб']
const MON = ['янв', 'фев', 'мар', 'апр', 'мая', 'июн', 'июл', 'авг', 'сен', 'окт', 'ноя', 'дек']

/** Что умеют оба вида для своей оболочки */
export interface DayScaleHandle {
  scrollToToday: () => void
  /** День под указателем (для перетаскивания задачи без даты); null — мимо шкалы */
  dayAt: (clientX: number, clientY: number) => string | null
}

export const diffDays = (from: string, to: string): number =>
  Math.round((parseDateKey(to).getTime() - parseDateKey(from).getTime()) / 86400000)
export const shiftKey = (key: string, days: number): string => toDateKey(addDays(parseDateKey(key), days))
const clampKey = (key: string, lo: string, hi: string) => (key < lo ? lo : key > hi ? hi : key)

export interface DayScale {
  today: string
  startKey: string
  days: Date[]
  /** Номер дня от начала шкалы; может быть вне её (меньше 0 или больше последнего) */
  idx: (key: string) => number
  todayIdx: number
  gridW: number
}

/** Диапазон дней: все даты задач и сегодня, с запасом по краям */
export function useDayScale(cards: Card[], today: string): DayScale {
  return useMemo(() => {
    let min = today
    let max = today
    for (const c of cards) {
      if (!c.date) continue
      if (c.date < min) min = c.date
      if ((c.endDate ?? c.date) > max) max = c.endDate ?? c.date
    }
    min = clampKey(min, shiftKey(today, -MAX_BACK), today)
    max = clampKey(max, today, shiftKey(today, MAX_AHEAD))
    const startKey = shiftKey(min, -1)
    const count = Math.max(MIN_DAYS, diffDays(startKey, max) + 3)
    const first = parseDateKey(startKey)
    return {
      today,
      startKey,
      days: Array.from({ length: count }, (_, i) => addDays(first, i)),
      idx: (key: string) => diffDays(startKey, key),
      todayIdx: diffDays(startKey, today),
      gridW: count * DAY_W,
    }
  }, [cards, today])
}

/** Прокрутка шкалы: сегодня — по центру при открытии; день под указателем */
export function useDayScroll(ref: RefObject<HTMLDivElement>, scale: DayScale): DayScaleHandle {
  const scrollToToday = () => {
    const el = ref.current
    if (el) el.scrollLeft = Math.max(0, scale.todayIdx * DAY_W - el.clientWidth / 2)
  }
  useEffect(() => {
    scrollToToday()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  // Задачу перенесли раньше первого дня — шкала началась раньше: держим те же дни на экране
  const prevStart = useRef(scale.startKey)
  useLayoutEffect(() => {
    if (ref.current) ref.current.scrollLeft += diffDays(scale.startKey, prevStart.current) * DAY_W
    prevStart.current = scale.startKey
  }, [ref, scale.startKey])

  const dayAt = (x: number, y: number): string | null => {
    const root = ref.current
    const days = root?.querySelector('.gantt-days')
    const corner = root?.querySelector('.gantt-head .gantt-corner')
    if (!root || !days || !corner) return null
    const r = root.getBoundingClientRect()
    if (x <= corner.getBoundingClientRect().right || x > r.right || y < r.top || y > r.bottom) return null
    const i = Math.floor((x - days.getBoundingClientRect().left) / DAY_W)
    return i >= 0 && i < scale.days.length ? shiftKey(scale.startKey, i) : null
  }
  return { scrollToToday, dayAt }
}

/** Липкая шапка: месяцы и дни */
export function DayHeader({ scale, corner }: { scale: DayScale; corner: ReactNode }) {
  const months: { label: string; span: number }[] = []
  for (const d of scale.days) {
    const label = `${MON[d.getMonth()]} ${d.getFullYear() % 100}`
    const last = months[months.length - 1]
    if (last?.label === label) last.span += 1
    else months.push({ label, span: 1 })
  }
  return (
    <>
      <div className="gantt-months">
        <div className="gantt-left gantt-corner" />
        <div className="gantt-months-track" style={{ width: scale.gridW }}>
          {months.map((s, i) => (
            <div key={i} className="gantt-month" style={{ width: s.span * DAY_W }}>
              {s.label}
            </div>
          ))}
        </div>
      </div>
      <div className="gantt-head">
        <div className="gantt-left gantt-corner">{corner}</div>
        <div className="gantt-days" style={{ width: scale.gridW }}>
          {scale.days.map((d, i) => (
            <div key={i} className={'gantt-day' + (i === scale.todayIdx ? ' today' : '') + (isWeekend(d) ? ' weekend' : '')}>
              <div className="gantt-day-wd">{WD[d.getDay()]}</div>
              <div className="gantt-day-num">{d.getDate()}</div>
            </div>
          ))}
        </div>
      </div>
    </>
  )
}

const isWeekend = (d: Date) => d.getDay() === 0 || d.getDay() === 6

/** Подложка: белые колонки, сетка по дням, выходные, «сегодня» */
export function DayGrid({ scale, height }: { scale: DayScale; height: number | string }) {
  return (
    <div className="gantt-grid-bg" style={{ width: scale.gridW, height }}>
      {scale.days.map((d, i) => (isWeekend(d) ? <div key={i} className="gantt-weekend" style={{ left: i * DAY_W }} /> : null))}
      <div className="gantt-today-line" style={{ left: scale.todayIdx * DAY_W }} />
    </div>
  )
}

/** Задача целиком за краем шкалы — метка с датой у края вместо полосы */
export function OutOfRange({ card, scale, onOpen, top }: { card: Card; scale: DayScale; onOpen: () => void; top?: number }) {
  const before = scale.idx(card.endDate ?? card.date!) < 0
  const d = parseDateKey(before ? card.endDate ?? card.date! : card.date!)
  const label = `${d.getDate()} ${MON[d.getMonth()]} ${d.getFullYear()}`
  return (
    <div className="gantt-out" style={{ top }}>
      <button type="button" style={before ? undefined : { marginLeft: 'auto' }} onClick={onOpen} title={card.title}>
        {before ? `← ${label}` : `${label} →`} · {card.title}
      </button>
    </div>
  )
}

// ---------- Перетаскивание и растягивание полосы ----------

export type DragMode = 'move' | 'resize-l' | 'resize-r'
export interface SpanDrag {
  cardId: ID
  mode: DragMode
  pointerId: number
  startX: number
  /** Даты в начале перетаскивания: по ним, а не по номерам дней, — шкала могла сдвинуться */
  from: string
  to: string
  /** На сколько дней сдвинут указатель */
  delta: number
  moved: boolean
}

/** Даты полосы с учётом перетаскивания */
export function dragSpan(d: SpanDrag): { from: string; to: string } {
  if (d.mode === 'move') return { from: shiftKey(d.from, d.delta), to: shiftKey(d.to, d.delta) }
  if (d.mode === 'resize-l') {
    const from = shiftKey(d.from, d.delta)
    return { from: from > d.to ? d.to : from, to: d.to }
  }
  const to = shiftKey(d.to, d.delta)
  return { from: d.from, to: to < d.from ? d.from : to }
}

export function useSpanDrag(onSpan: (id: ID, from: string, to: string) => void) {
  const [drag, setDrag] = useState<SpanDrag | null>(null)
  const ref = useRef<SpanDrag | null>(null)
  const commit = useRef(onSpan)
  commit.current = onSpan
  // Клик, который браузер шлёт сразу после перетаскивания, открыл бы карточку
  const suppressClick = useRef(false)
  const set = (d: SpanDrag | null) => {
    ref.current = d
    setDrag(d)
  }

  useEffect(() => {
    const move = (e: PointerEvent) => {
      const d = ref.current
      if (!d || e.pointerId !== d.pointerId) return
      const delta = Math.round((e.clientX - d.startX) / DAY_W)
      if (delta !== d.delta) set({ ...d, delta, moved: true })
    }
    const up = (e: PointerEvent) => {
      const d = ref.current
      if (!d || e.pointerId !== d.pointerId) return
      set(null)
      if (!d.moved) return
      suppressClick.current = true
      setTimeout(() => (suppressClick.current = false), 50)
      const s = dragSpan(d)
      if (e.type === 'pointerup' && (s.from !== d.from || s.to !== d.to)) commit.current(d.cardId, s.from, s.to)
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
    window.addEventListener('pointercancel', up)
    return () => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
      window.removeEventListener('pointercancel', up)
    }
  }, [])

  const begin = (c: Card, mode: DragMode) => (e: React.PointerEvent) => {
    if (e.button !== 0 || !c.date) return
    e.preventDefault()
    e.stopPropagation()
    ;(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId)
    set({ cardId: c.id, mode, pointerId: e.pointerId, startX: e.clientX, from: c.date, to: c.endDate ?? c.date, delta: 0, moved: false })
  }
  /** Настоящий клик (а не конец перетаскивания) */
  const isClick = () => !suppressClick.current && !ref.current
  return { drag, begin, isClick }
}
