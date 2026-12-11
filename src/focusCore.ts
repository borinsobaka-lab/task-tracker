// Фокус-таймер: чистая логика без интерфейса — настройки по умолчанию и расчёт,
// когда закончатся идущие отрезки. Используется приложением и воркером (push в
// конце помидора, когда приложение закрыто).

import type { FocusLive, FocusSettings } from './types'

export interface ResolvedSettings {
  work: number
  short: number
  long: number
  every: number
  goal: number
  autoBreak: boolean
  autoWork: boolean
  sound: boolean
}

const clamp = (v: number | undefined, def: number, min: number, max: number) =>
  typeof v === 'number' && Number.isFinite(v) ? Math.min(max, Math.max(min, Math.round(v))) : def

export function resolveSettings(s?: FocusSettings): ResolvedSettings {
  return {
    work: clamp(s?.work, 25, 1, 180),
    short: clamp(s?.short, 5, 1, 60),
    long: clamp(s?.long, 15, 1, 90),
    every: clamp(s?.every, 4, 2, 12),
    goal: clamp(s?.goal, 8, 1, 30),
    autoBreak: s?.autoBreak !== false,
    autoWork: s?.autoWork === true,
    sound: s?.sound !== false,
  }
}

export interface FocusEnd {
  /** Один и тот же конец отрезка даёт один ключ на любом устройстве */
  key: string
  type: 'work-done' | 'break-done'
  /** Когда, мс */
  at: number
  /** Следом — длинный перерыв (для work-done) */
  long?: boolean
  /** Сколько минут перерыва следом (для work-done) */
  breakMin?: number
  cardId?: string
}

const MIN = 60_000
const keyOf = (type: string, at: number) => `${type}:${Math.round(at / 1000)}`

/**
 * Какие сигналы впереди у идущего таймера: конец помидора и — если перерыв
 * начинается сам — конец перерыва за ним. На паузе и у секундомера концов нет.
 */
export function focusEnds(live: Pick<FocusLive, 'run' | 'round'> | undefined | null, set: ResolvedSettings): FocusEnd[] {
  const run = live?.run
  if (!run || run.pausedAt || !run.duration) return []
  const endAt = run.startedAt + run.pausedMs + run.duration
  if (run.phase === 'break') return [{ key: keyOf('break-done', endAt), type: 'break-done', at: endAt }]
  const long = ((live?.round ?? 0) + 1) % set.every === 0
  const breakMin = long ? set.long : set.short
  const out: FocusEnd[] = [{ key: keyOf('work-done', endAt), type: 'work-done', at: endAt, long, breakMin, ...(run.cardId ? { cardId: run.cardId } : {}) }]
  if (set.autoBreak) out.push({ key: keyOf('break-done', endAt + breakMin * MIN), type: 'break-done', at: endAt + breakMin * MIN })
  return out
}

/** Текст сигнала — один и тот же в приложении, в push и в Android-оболочке */
export function focusEndText(e: FocusEnd, taskTitle?: string): { title: string; body: string } {
  if (e.type === 'break-done') return { title: 'Перерыв окончен', body: 'Пора вернуться к делу' }
  return { title: 'Помидор готов', body: [taskTitle, `${e.long ? 'Длинный перерыв' : 'Перерыв'} ${e.breakMin} мин`].filter(Boolean).join(' · ') }
}
