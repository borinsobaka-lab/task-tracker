// Фокус-таймер (помидор / секундомер). Состояние — на устройстве (localStorage),
// время считается от меток начала, поэтому таймер переживает перезагрузку и сон
// вкладки. Законченные отрезки складываются в pending — их записывает в общие
// данные FocusRunner (он один знает про хранилище).

import { useEffect, useState, useSyncExternalStore } from 'react'
import type { FocusLive, FocusRun, FocusSession, ID } from '../types'
import { resolveSettings } from '../focusCore'
import type { ResolvedSettings } from '../focusCore'
import { toDateKey } from '../utils'

export type FocusMode = 'pomo' | 'free'
export type { FocusRun }
export { resolveSettings }
export type { ResolvedSettings }

export type FocusDraft = Omit<FocusSession, 'memberId' | 'updatedAt' | 'title'>

export interface FocusState {
  run: FocusRun | null
  /** Выбранная задача (когда таймер не идёт) */
  cardId?: ID
  mode: FocusMode
  /** Помидоров подряд в текущем круге (до длинного перерыва) и день круга */
  round: number
  roundDay: string
  /** Что предложить дальше, когда отрезок закончился без автозапуска */
  next?: 'work' | 'break'
  /** Отрезки, ещё не записанные в общие данные */
  pending: FocusDraft[]
  /** Когда состояние менялось последний раз, мс (для сверки с другими устройствами) */
  at?: number
}

export type FocusEvent = { type: 'work-done' | 'break-done'; at: number; long?: boolean; cardId?: ID }

const LS = 'tt.focus'
const MIN = 60_000
/** Отрезок короче минуты не записываем */
const MIN_RECORD_MS = MIN
/** Если отрезок кончился давно (вкладка спала), следующий сам не запускаем */
const STALE_MS = 2 * MIN

const empty = (): FocusState => ({ run: null, mode: 'pomo', round: 0, roundDay: toDateKey(new Date()), pending: [] })

function read(): FocusState {
  try {
    const raw = localStorage.getItem(LS)
    if (raw) {
      const s = JSON.parse(raw) as FocusState
      if (s && typeof s === 'object' && Array.isArray(s.pending)) return s
    }
  } catch {
    /* повреждённое состояние — начинаем с чистого */
  }
  return empty()
}

let state: FocusState = typeof localStorage === 'undefined' ? empty() : read()
const subs = new Set<() => void>()

function commit(next: FocusState) {
  state = next
  try {
    localStorage.setItem(LS, JSON.stringify(next))
  } catch {
    /* нет места — таймер продолжит работать до перезагрузки */
  }
  for (const f of subs) f()
}

/**
 * Правка поверх свежего состояния (его могла изменить соседняя вкладка).
 * at — момент изменения для сверки с другими устройствами; null — служебная
 * правка, которую другим устройствам знать не нужно.
 */
function mutate(fn: (s: FocusState) => FocusState | void, at: number | null | (() => number) = Date.now()) {
  const fresh = read()
  const day = toDateKey(new Date())
  if (fresh.roundDay !== day && !fresh.run) {
    fresh.round = 0
    fresh.roundDay = day
  }
  const next = fn(fresh) ?? fresh
  const stamp = typeof at === 'function' ? at() : at
  if (stamp !== null) next.at = Math.max(stamp, (next.at ?? 0) + 1)
  commit(next)
}

/** Состояние для других устройств (без локальной очереди записи) */
export function liveOf(s: FocusState): Omit<FocusLive, 'updatedAt'> {
  return { run: s.run, ...(s.cardId ? { cardId: s.cardId } : {}), mode: s.mode, round: s.round, roundDay: s.roundDay, ...(s.next ? { next: s.next } : {}), at: s.at ?? 0 }
}

/** Принять состояние, которое пришло с другого устройства (оно новее нашего) */
export function adoptFocus(live: Omit<FocusLive, 'updatedAt'>): void {
  const cur = read()
  commit({ run: live.run, ...(live.cardId ? { cardId: live.cardId } : {}), mode: live.mode, round: live.round, roundDay: live.roundDay, ...(live.next ? { next: live.next } : {}), pending: cur.pending, at: live.at })
}

if (typeof window !== 'undefined') {
  window.addEventListener('storage', (e) => {
    if (e.key !== LS) return
    state = read()
    for (const f of subs) f()
  })
}

export const getFocus = (): FocusState => state
export function subscribeFocus(cb: () => void): () => void {
  subs.add(cb)
  return () => subs.delete(cb)
}
/** Состояние таймера (перерисовка — при старте, паузе, смене задачи; не каждую секунду) */
export function useFocus(): FocusState {
  return useSyncExternalStore(subscribeFocus, getFocus)
}
/** Текущее время, обновляется раз в секунду, пока active */
export function useNow(active: boolean): number {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (!active) return
    setNow(Date.now())
    const t = setInterval(() => setNow(Date.now()), 500)
    return () => clearInterval(t)
  }, [active])
  return now
}

/** Сколько чистого времени прошло в отрезке */
export function elapsedMs(run: FocusRun, now = Date.now()): number {
  return Math.max(0, (run.pausedAt ?? now) - run.startedAt - run.pausedMs)
}
/** Сколько осталось (для секундомера — 0) */
export function remainingMs(run: FocusRun, now = Date.now()): number {
  return run.duration ? Math.max(0, run.duration - elapsedMs(run, now)) : 0
}

const newId = () => `f${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`

function draftOf(run: FocusRun, endAt: number, full: boolean): FocusDraft | null {
  const ms = elapsedMs(run, endAt)
  if (ms < MIN_RECORD_MS) return null
  return {
    id: run.id,
    ...(run.cardId ? { cardId: run.cardId } : {}),
    start: new Date(run.startedAt).toISOString(),
    end: new Date(endAt).toISOString(),
    minutes: Math.max(1, Math.round(ms / MIN)),
    mode: run.mode,
    ...(full ? { full: true } : {}),
    ...(run.distractions ? { distractions: run.distractions } : {}),
  }
}

const workRun = (s: FocusState, set: ResolvedSettings, at: number, id = newId()): FocusRun => ({
  id,
  phase: 'work',
  mode: s.mode,
  ...(s.cardId ? { cardId: s.cardId } : {}),
  startedAt: at,
  duration: s.mode === 'pomo' ? set.work * MIN : 0,
  pausedMs: 0,
  distractions: 0,
})

const breakRun = (s: FocusState, set: ResolvedSettings, at: number, id = newId()): FocusRun => {
  const long = s.round > 0 && s.round % set.every === 0
  return { id, phase: 'break', mode: 'pomo', ...(long ? { long: true } : {}), startedAt: at, duration: (long ? set.long : set.short) * MIN, pausedMs: 0, distractions: 0 }
}

/** Начать работу (помидор или секундомер — по выбранному режиму) */
export function startWork(set: ResolvedSettings, cardId?: ID | null): void {
  mutate((s) => {
    if (s.run?.phase === 'work') return
    if (cardId !== undefined) s.cardId = cardId ?? undefined
    s.run = workRun(s, set, Date.now())
    delete s.next
  })
}

export function startBreak(set: ResolvedSettings): void {
  mutate((s) => {
    if (s.run) return
    s.run = breakRun(s, set, Date.now())
    delete s.next
  })
}

export function pauseFocus(): void {
  mutate((s) => {
    if (s.run && !s.run.pausedAt) s.run.pausedAt = Date.now()
  })
}

export function resumeFocus(): void {
  mutate((s) => {
    if (!s.run?.pausedAt) return
    s.run.pausedMs += Date.now() - s.run.pausedAt
    delete s.run.pausedAt
  })
}

/** Завершить раньше времени: работа записывается как есть (без помидора), перерыв пропускается */
export function stopFocus(): void {
  mutate((s) => {
    const run = s.run
    if (!run) return
    if (run.phase === 'work') {
      const d = draftOf(run, run.pausedAt ?? Date.now(), false)
      if (d) s.pending.push(d)
      delete s.next
    } else s.next = 'work'
    s.run = null
  })
}

/** Выбрать задачу; во время работы отрезок переходит на новую задачу целиком */
export function setFocusCard(cardId: ID | null): void {
  mutate((s) => {
    s.cardId = cardId ?? undefined
    if (s.run?.phase === 'work') {
      if (cardId) s.run.cardId = cardId
      else delete s.run.cardId
    }
  })
}

export function setFocusMode(mode: FocusMode): void {
  mutate((s) => {
    if (!s.run) s.mode = mode
  })
}

/** Записали мысль «на потом» — считаем отвлечение */
export function addDistraction(): void {
  mutate((s) => {
    if (s.run?.phase === 'work') s.run.distractions++
  })
}

/** Отрезки записаны в общие данные — убрать из очереди */
export function clearPending(ids: string[]): void {
  if (!ids.length) return
  mutate((s) => {
    s.pending = s.pending.filter((p) => !ids.includes(p.id))
  }, null)
}

/**
 * Довести таймер до текущего момента: закончить истёкшие отрезки и запустить
 * следующие (если включён автозапуск). Возвращает, что произошло, — для звука.
 */
export function advanceFocus(set: ResolvedSettings, now = Date.now()): FocusEvent[] {
  const cur = state.run
  if (!cur || cur.pausedAt || !cur.duration || elapsedMs(cur, now) < cur.duration) return []
  const events: FocusEvent[] = []
  // Момент изменения — конец отрезка: все устройства доводят таймер одинаково
  // и не перезаписывают друг друга
  mutate((s) => {
    for (let guard = 0; guard < 6; guard++) {
      const run = s.run
      if (!run || run.pausedAt || !run.duration || elapsedMs(run, now) < run.duration) break
      const endAt = run.startedAt + run.pausedMs + run.duration
      const stale = now - endAt > STALE_MS
      if (run.phase === 'work') {
        const d = draftOf(run, endAt, true)
        if (d && !s.pending.some((p) => p.id === d.id)) s.pending.push(d)
        s.round++
        events.push({ type: 'work-done', at: endAt, cardId: run.cardId })
        if (set.autoBreak) {
          s.run = breakRun(s, set, endAt, run.id + 'b')
          events[events.length - 1].long = s.run.long
        } else {
          s.run = null
          s.next = 'break'
        }
      } else {
        events.push({ type: 'break-done', at: endAt })
        if (set.autoWork && !stale) s.run = workRun(s, set, endAt, run.id + 'w')
        else {
          s.run = null
          s.next = 'work'
        }
      }
    }
  }, () => (events.length ? events[events.length - 1].at : Date.now()))
  return events
}

/** «24:59» / «1:05:00» */
export function fmtClock(ms: number): string {
  const total = Math.max(0, Math.ceil(ms / 1000))
  const h = Math.floor(total / 3600)
  const m = Math.floor((total % 3600) / 60)
  const s = total % 60
  const pad = (n: number) => String(n).padStart(2, '0')
  return h ? `${h}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}`
}

/** Попросить оболочку открыть раздел «Фокус» (из окна задачи, меню карточки) */
export function openFocusView(): void {
  window.dispatchEvent(new CustomEvent('tt:focus-open'))
}
