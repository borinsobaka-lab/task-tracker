// Статистика фокуса: сегодня, неделя, серия дней, разбивка по задачам.

import type { FocusSession, ID } from '../types'
import { addDays, parseDateKey, toDateKey } from '../utils'

export const dayOf = (iso: string): string => toDateKey(new Date(iso))

/** «45 мин», «2 ч», «2 ч 15 мин» */
export function fmtMinutes(min: number): string {
  const m = Math.round(min)
  if (m < 60) return `${m} мин`
  const h = Math.floor(m / 60)
  return m % 60 ? `${h} ч ${m % 60} мин` : `${h} ч`
}

/** «1 помидор», «3 помидора», «5 помидоров» */
export function pomoWord(n: number): string {
  const a = n % 10
  const b = n % 100
  return a === 1 && b !== 11 ? 'помидор' : a >= 2 && a <= 4 && (b < 12 || b > 14) ? 'помидора' : 'помидоров'
}
export function dayWord(n: number): string {
  const a = n % 10
  const b = n % 100
  return a === 1 && b !== 11 ? 'день' : a >= 2 && a <= 4 && (b < 12 || b > 14) ? 'дня' : 'дней'
}

export interface DayStat {
  key: string
  /** «пн», «вт»… */
  label: string
  minutes: number
  pomos: number
  today: boolean
}

export interface TaskStat {
  cardId?: ID
  title: string
  minutes: number
  pomos: number
}

export interface FocusStats {
  today: { minutes: number; pomos: number; sessions: FocusSession[] }
  /** Последние 7 дней, сегодня — последний */
  week: DayStat[]
  weekMinutes: number
  weekPomos: number
  /** Дней подряд с фокусом (сегодня считается, если уже был фокус) */
  streak: number
  /** На что ушло время за 7 дней, по убыванию */
  byTask: TaskStat[]
  /** Час суток, на который приходится больше всего фокуса за 30 дней (если данных хватает) */
  peakHour: number | null
}

const WD = ['вс', 'пн', 'вт', 'ср', 'чт', 'пт', 'сб']

export function focusStats(sessions: FocusSession[], titleOf: (cardId: ID) => string | undefined, now = new Date()): FocusStats {
  const todayKey = toDateKey(now)
  const byDay = new Map<string, { minutes: number; pomos: number }>()
  for (const s of sessions) {
    const k = dayOf(s.start)
    const d = byDay.get(k) ?? { minutes: 0, pomos: 0 }
    d.minutes += s.minutes
    if (s.full) d.pomos++
    byDay.set(k, d)
  }
  const week: DayStat[] = []
  for (let i = 6; i >= 0; i--) {
    const date = addDays(parseDateKey(todayKey), -i)
    const key = toDateKey(date)
    const d = byDay.get(key)
    week.push({ key, label: WD[date.getDay()], minutes: d?.minutes ?? 0, pomos: d?.pomos ?? 0, today: i === 0 })
  }
  let streak = 0
  for (let i = 0; i < 366; i++) {
    const key = toDateKey(addDays(parseDateKey(todayKey), -i))
    if (byDay.get(key)?.minutes) streak++
    else if (i > 0) break // сегодня ещё можно не успеть — серию не рвём
  }
  const weekFrom = week[0].key
  const tasks = new Map<string, TaskStat>()
  for (const s of sessions) {
    if (dayOf(s.start) < weekFrom) continue
    const key = s.cardId ?? ''
    const t = tasks.get(key) ?? { cardId: s.cardId, title: s.cardId ? (titleOf(s.cardId) ?? s.title ?? 'Удалённая задача') : 'Без задачи', minutes: 0, pomos: 0 }
    t.minutes += s.minutes
    if (s.full) t.pomos++
    tasks.set(key, t)
  }
  // Лучший час: куда приходится больше всего минут за 30 дней
  const monthFrom = toDateKey(addDays(parseDateKey(todayKey), -30))
  const hours = new Array<number>(24).fill(0)
  let counted = 0
  for (const s of sessions) {
    if (dayOf(s.start) < monthFrom) continue
    hours[new Date(s.start).getHours()] += s.minutes
    counted++
  }
  const peak = hours.indexOf(Math.max(...hours))
  const today = byDay.get(todayKey)
  return {
    today: { minutes: today?.minutes ?? 0, pomos: today?.pomos ?? 0, sessions: sessions.filter((s) => dayOf(s.start) === todayKey) },
    week,
    weekMinutes: week.reduce((a, d) => a + d.minutes, 0),
    weekPomos: week.reduce((a, d) => a + d.pomos, 0),
    streak,
    byTask: [...tasks.values()].sort((a, b) => b.minutes - a.minutes),
    peakHour: counted >= 8 ? peak : null,
  }
}
