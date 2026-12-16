// Перетаскивание в календаре своими pointer-событиями: перенос блока по сетке,
// изменение длительности, перенос в «весь день» и в панель «Без даты».
// Мышь тащит сразу, палец — после короткого удержания (иначе прокрутка дня
// случайно двигала бы задачу).

import React, { useEffect, useRef, useState } from 'react'
import type { ID } from '../../types'
import { clamp, minToTime } from '../../utils'
import { DAY_MIN, SNAP, yToMin } from './calendarLayout'

const DRAG_THRESHOLD = 4 // px: меньше — это клик
// Тач: сколько удерживать палец, прежде чем карточка «возьмётся» и начнётся drag.
// Пока удержание не сработало, движение пальца прокручивает день, а не двигает задачу.
const HOLD_MS = 220
const PENDING_SLOP = 8 // px: сдвиг до срабатывания удержания трактуем как прокрутку

export type DragKind = 'block' | 'resize' | 'allday' | 'unscheduled'

export interface DragSource {
  kind: DragKind
  cardId: ID
}

export type DragTarget =
  | { type: 'slot'; dayIdx: number; startMin: number; durationMin: number }
  | { type: 'allday'; dayIdx: number }
  | { type: 'unschedule' }
  | null

export interface DragState {
  source: DragSource
  pointerId: number
  startX: number
  startY: number
  moved: boolean
  /** Перетаскивание активировано: для мыши — сразу, для тача — после удержания */
  active: boolean
  /** scrollTop контейнера в момент нажатия — для ручной прокрутки в фазе ожидания */
  startScrollTop: number
  /** В фазе ожидания палец повели — это прокрутка, значит не клик и не drag */
  scrolled: boolean
  /** Смещение точки захвата от начала блока, минут (для kind='block') */
  grabOffsetMin: number
  durationMin: number
  /** Для ресайза: день и начало не меняются */
  fixedDayIdx: number
  fixedStartMin: number
  origDate?: string
  origStart?: string
  origDur?: number
  target: DragTarget
}

export interface DragOptions {
  grabOffsetMin?: number
  durationMin: number
  fixedDayIdx?: number
  fixedStartMin?: number
  origDate?: string
  origStart?: string
  origDur?: number
}

function targetsEqual(a: DragTarget, b: DragTarget): boolean {
  if (a === b) return true
  if (!a || !b || a.type !== b.type) return false
  if (a.type === 'slot' && b.type === 'slot')
    return a.dayIdx === b.dayIdx && a.startMin === b.startMin && a.durationMin === b.durationMin
  if (a.type === 'allday' && b.type === 'allday') return a.dayIdx === b.dayIdx
  return true // оба 'unschedule'
}

export interface CalendarDragRefs {
  grid: React.RefObject<HTMLDivElement>
  head: React.RefObject<HTMLDivElement>
  scroll: React.RefObject<HTMLDivElement>
  sidebar: React.RefObject<HTMLElement>
  sidebarList: React.RefObject<HTMLDivElement>
}

interface Params {
  refs: CalendarDragRefs
  gutterW: number
  dayKeys: string[]
  onClick: (cardId: ID) => void
  onSchedule: (cardId: ID, date: string | null, time?: string | null, durationMin?: number) => void
}

export function useCalendarDrag({ refs, gutterW, dayKeys, onClick, onSchedule }: Params) {
  const [drag, setDrag] = useState<DragState | null>(null)
  const dragRef = useRef<DragState | null>(null)
  dragRef.current = drag

  // Таймер удержания перед началом перетаскивания (тач)
  const pressTimerRef = useRef<number | null>(null)
  const clearPressTimer = (): void => {
    if (pressTimerRef.current !== null) {
      clearTimeout(pressTimerRef.current)
      pressTimerRef.current = null
    }
  }
  useEffect(() => clearPressTimer, [])

  // Контейнер, который прокручиваем пальцем в фазе ожидания (до начала drag)
  const scrollElFor = (kind: DragKind): HTMLDivElement | null =>
    kind === 'unscheduled' ? refs.sidebarList.current : refs.scroll.current
  /** Что прокручивает палец в фазе ожидания удержания (выбирается при нажатии) */
  const pendingScrollElRef = useRef<HTMLElement | null>(null)

  // Отмена перетаскивания по Escape
  useEffect(() => {
    if (!drag) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        clearPressTimer()
        setDrag(null)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [drag])

  // ---------- Геометрия ----------

  const computeTarget = (x: number, y: number, d: DragState): DragTarget => {
    const grid = refs.grid.current
    const head = refs.head.current
    if (!grid || !head) return null

    if (d.source.kind === 'resize') {
      const endMin = clamp(Math.round(yToMin(grid, y) / SNAP) * SNAP, d.fixedStartMin + SNAP, DAY_MIN)
      return { type: 'slot', dayIdx: d.fixedDayIdx, startMin: d.fixedStartMin, durationMin: endMin - d.fixedStartMin }
    }

    // Бросок на панель «Без даты» — снять с календаря
    const sb = refs.sidebar.current
    if (sb && d.source.kind !== 'unscheduled') {
      const r = sb.getBoundingClientRect()
      if (x >= r.left && x <= r.right && y >= r.top && y <= r.bottom) return { type: 'unschedule' }
    }

    const nDays = dayKeys.length
    const grect = grid.getBoundingClientRect()
    const left = grect.left + gutterW
    const colW = (grect.width - gutterW) / nDays
    if (colW <= 0 || x < left || x > grect.right) return null
    const dayIdx = clamp(Math.floor((x - left) / colW), 0, nDays - 1)

    const hrect = head.getBoundingClientRect()
    if (y < hrect.bottom) return y >= hrect.top ? { type: 'allday', dayIdx } : null

    const pMin = yToMin(grid, y)
    const dur = Math.min(d.durationMin, DAY_MIN)
    const raw =
      d.source.kind === 'block' ? Math.round((pMin - d.grabOffsetMin) / SNAP) * SNAP : Math.floor(pMin / SNAP) * SNAP
    const startMin = clamp(raw, 0, DAY_MIN - dur)
    return { type: 'slot', dayIdx, startMin, durationMin: dur }
  }

  const autoScroll = (y: number): void => {
    const sc = refs.scroll.current
    const head = refs.head.current
    if (!sc || !head) return
    const r = sc.getBoundingClientRect()
    const topEdge = head.getBoundingClientRect().bottom
    if (y > topEdge && y < topEdge + 32) sc.scrollTop -= 16
    else if (y > r.bottom - 32 && y < r.bottom + 80) sc.scrollTop += 16
  }

  // Применяет бросок (ставит задачу на выбранное место). Вызывается и из штатного
  // onPointerUp элемента, и из window-фолбэка — если у элемента потерялся capture.
  const applyDrop = (d: DragState): void => {
    const t = d.target
    if (!t) return
    const id = d.source.cardId
    if (t.type === 'unschedule') {
      if (d.origDate) onSchedule(id, null)
      return
    }
    const date = dayKeys[t.dayIdx]
    if (t.type === 'allday') {
      if (d.origDate === date && !d.origStart) return
      onSchedule(id, date, null)
      return
    }
    const time = minToTime(t.startMin)
    if (d.origDate === date && d.origStart === time && d.origDur === t.durationMin) return
    onSchedule(id, date, time, t.durationMin)
  }

  // Слежение за целью (общая часть штатного обработчика и window-фолбэка)
  const track = (e: PointerEvent | React.PointerEvent, d: DragState): void => {
    autoScroll(e.clientY)
    const target = computeTarget(e.clientX, e.clientY, d)
    if (d.moved && targetsEqual(d.target, target)) return
    setDrag({ ...d, moved: true, target })
  }

  // Свежие замыкания для window-обработчиков, подписанных один раз
  const latest = useRef({ applyDrop, track })
  latest.current = { applyDrop, track }

  // Страховка на уровне window. Штатные pointer-обработчики висят на самом блоке
  // и полагаются на pointer-capture. Если capture теряется (фоновая синхронизация
  // перерисовала/подменила карточку, блок на миг размонтировался и т.п.), то
  // pointerup до блока не доходит. Поэтому дублируем финал через window.
  //
  // ВАЖНО: lostpointercapture тут НЕ слушаем — он может прилететь ПОСРЕДИ жеста
  // (при перерисовке), и снимать drag по нему нельзя. Настоящее завершение всегда
  // приходит как pointerup/cancel.
  useEffect(() => {
    const release = (e: PointerEvent): void => {
      const d = dragRef.current
      if (!d || e.pointerId !== d.pointerId) return
      // Даём сработать штатному обработчику блока (если capture цел, он уже применит
      // бросок и сбросит drag). Если через макротаск drag всё ещё висит — доводим сами.
      setTimeout(() => {
        const d2 = dragRef.current
        if (d2 && d2.pointerId === e.pointerId) {
          clearPressTimer()
          if (e.type === 'pointerup' && d2.moved && !d2.scrolled) latest.current.applyDrop(d2)
          setDrag(null)
        }
      }, 0)
    }
    // Пока capture цел, штатный onDragMove гасит событие (stopPropagation), и до
    // window оно не доходит — здесь цель обновляется только при потере capture.
    const move = (e: PointerEvent): void => {
      const d = dragRef.current
      if (!d || e.pointerId !== d.pointerId || !d.active || d.scrolled) return
      latest.current.track(e, d)
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', release)
    window.addEventListener('pointercancel', release)
    return () => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', release)
      window.removeEventListener('pointercancel', release)
    }
  }, [])

  // ---------- Обработчики ----------

  const beginDrag = (e: React.PointerEvent, source: DragSource, opts: DragOptions): void => {
    if (e.button !== 0) return
    e.preventDefault()
    e.stopPropagation()
    e.currentTarget.setPointerCapture(e.pointerId)
    clearPressTimer()
    const immediate = e.pointerType === 'mouse'
    // Закреплённые «на весь день»: если их зона переполнена, палец листает её саму,
    // а не сетку часов под ней
    let scrollEl: HTMLElement | null = scrollElFor(source.kind)
    if (source.kind === 'allday') {
      const zone = e.currentTarget.closest('.cal-allday') as HTMLElement | null
      if (zone && zone.scrollHeight > zone.clientHeight + 1) scrollEl = zone
    }
    pendingScrollElRef.current = scrollEl
    setDrag({
      source,
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      moved: false,
      active: immediate,
      startScrollTop: scrollEl?.scrollTop ?? 0,
      scrolled: false,
      grabOffsetMin: opts.grabOffsetMin ?? 0,
      durationMin: opts.durationMin,
      fixedDayIdx: opts.fixedDayIdx ?? 0,
      fixedStartMin: opts.fixedStartMin ?? 0,
      origDate: opts.origDate,
      origStart: opts.origStart,
      origDur: opts.origDur,
      target: null,
    })
    if (!immediate) {
      const pid = e.pointerId
      pressTimerRef.current = window.setTimeout(() => {
        pressTimerRef.current = null
        setDrag((prev) => (prev && prev.pointerId === pid ? { ...prev, active: true } : prev))
        // Тактильный отклик «взял» (где поддерживается)
        navigator.vibrate?.(12)
      }, HOLD_MS)
    }
  }

  const onPointerMove = (e: React.PointerEvent): void => {
    if (!drag || e.pointerId !== drag.pointerId) return
    // Не даём событию всплыть к родительскому блоку (ручка ресайза вложена в блок)
    e.stopPropagation()

    // Фаза ожидания удержания: карточка ещё не «взята» — палец прокручивает день.
    if (!drag.active) {
      const dy = e.clientY - drag.startY
      if (!drag.scrolled && Math.hypot(e.clientX - drag.startX, dy) <= PENDING_SLOP) return
      // Повели пальцем раньше, чем сработало удержание → это жест прокрутки на всё касание
      clearPressTimer()
      const sc = pendingScrollElRef.current
      if (sc) sc.scrollTop = drag.startScrollTop - dy
      if (!drag.scrolled) setDrag((prev) => (prev ? { ...prev, scrolled: true } : prev))
      return
    }

    if (!drag.moved && Math.hypot(e.clientX - drag.startX, e.clientY - drag.startY) <= DRAG_THRESHOLD) return
    track(e, drag)
  }

  const onPointerUp = (e: React.PointerEvent): void => {
    if (!drag || e.pointerId !== drag.pointerId) return
    e.stopPropagation()
    clearPressTimer()
    const d = drag
    setDrag(null)
    if (d.scrolled) return // это была прокрутка пальцем, а не клик/перетаскивание
    if (!d.moved) {
      // Порог не пройден — это клик (в т.ч. удержание без сдвига)
      if (d.source.kind !== 'resize') onClick(d.source.cardId)
      return
    }
    applyDrop(d)
  }

  const onPointerCancel = (e: React.PointerEvent): void => {
    if (!drag || e.pointerId !== drag.pointerId) return
    e.stopPropagation()
    clearPressTimer()
    setDrag(null)
  }

  /** Состояние конкретной карточки: тащится ли она и «взята» ли (тач-удержание) */
  const stateOf = (cardId: ID, kinds: DragKind[]): { dragging: boolean; armed: boolean } => {
    const mine = !!drag && drag.source.cardId === cardId && kinds.includes(drag.source.kind)
    return { dragging: mine && drag!.moved, armed: mine && drag!.active && !drag!.moved }
  }

  return {
    drag,
    dragRef,
    beginDrag,
    stateOf,
    dragEvents: { onPointerMove, onPointerUp, onPointerCancel },
  }
}

export type CalendarDrag = ReturnType<typeof useCalendarDrag>
