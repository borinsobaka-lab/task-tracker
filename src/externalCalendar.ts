// Внешние календари (Google, Яндекс): клиент воркера /cal/* и хук событий
// для раздела «Календарь». Подключения — личные, по сессии входа по почте.

import { useEffect, useRef, useState } from 'react'
import { getCachedAuthApi, getSession } from './config'
import type { Card } from './types'
import { toDateKey } from './utils'
import { fetchWithTimeout } from './net'

export type ExtProvider = 'google' | 'yandex'
export type ExtStatus = 'accepted' | 'declined' | 'tentative' | 'needsAction'
/** Что отправлять из «Задач» во внешний календарь */
export type PushMode = 'none' | 'meetings' | 'timed' | 'all'

export interface ExtAttendee {
  name: string
  email: string
  status: ExtStatus
  optional: boolean
  resource: boolean
  organizer: boolean
  self: boolean
}

export interface ExtEvent {
  id: string
  provider: ExtProvider
  calendarId: string
  calendarName: string
  color: string
  eventId: string
  /** Ресурс CalDAV (Яндекс) */
  href?: string
  title: string
  description: string
  /** Описание в HTML (Google) или простой текст (Яндекс) */
  descriptionHtml: boolean
  location: string
  url: string
  allDay: boolean
  /** ISO (UTC) или 'YYYY-MM-DD' для событий на весь день (end — не включая) */
  start: string
  end: string
  organizer: { name: string; email: string } | null
  attendees: ExtAttendee[]
  myStatus: ExtStatus | 'organizer' | ''
  canRespond: boolean
  conference: {
    name: string
    video: { uri: string; label: string }[]
    phones: { uri: string; label: string; pin: string }[]
    more?: string
  } | null
  link: string
  recurring: boolean
  updated: string
  /** Событие отправлено из «Задач»: id задачи */
  cardId: string
  /** Время или название изменили во внешнем календаре */
  extChanged?: boolean
}

export interface ExtAccounts {
  googleAvailable: boolean
  google: { email: string; push: PushMode; error: string } | null
  yandex: { login: string; push: PushMode; target: string; calendars: { href: string; name: string }[]; error: string } | null
}

export const PROVIDER_NAME: Record<ExtProvider, string> = { google: 'Google Календарь', yandex: 'Яндекс Календарь' }
export const PROVIDER_COLOR: Record<ExtProvider, string> = { google: '#1a73e8', yandex: '#fc3f1d' }

export class CalApiError extends Error {}

/** Синхронизация доступна: вход по почте (есть воркер и сессия) */
export function calendarSyncAvailable(): boolean {
  return !!getCachedAuthApi() && !!getSession()
}

async function api<T>(path: string, body?: unknown, signal?: AbortSignal): Promise<T> {
  const base = getCachedAuthApi()
  const s = getSession()
  if (!base || !s) throw new CalApiError('Календари подключаются при входе по почте')
  let res: Response
  try {
    res = await fetchWithTimeout(`${base}${path}`, {
      method: body === undefined ? 'GET' : 'POST',
      headers: { Authorization: `Bearer ${s.token}`, ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
      body: body === undefined ? undefined : JSON.stringify(body),
      cache: 'no-store',
      signal,
    })
  } catch {
    throw new CalApiError('Нет связи с сервером. Проверьте интернет.')
  }
  const data = await res.json().catch(() => ({}))
  if (!res.ok) throw new CalApiError(data?.message || `Ошибка сервера (${res.status})`)
  return data as T
}

export const fetchAccounts = () => api<ExtAccounts>('/cal/accounts')
export const googleAuthUrl = () => api<{ url: string }>('/cal/google/start', {}).then((r) => r.url)
export const connectYandex = (login: string, password: string) => api<ExtAccounts>('/cal/yandex/connect', { login, password })
export const saveCalSettings = (provider: ExtProvider, patch: { push?: PushMode; target?: string }) =>
  api<ExtAccounts>('/cal/settings', { provider, ...patch })
export const disconnectCalendar = (provider: ExtProvider) => api<ExtAccounts>('/cal/disconnect', { provider })

export async function respondToEvent(ev: ExtEvent, status: Exclude<ExtStatus, 'needsAction'>): Promise<void> {
  await api('/cal/respond', { provider: ev.provider, calendarId: ev.calendarId, eventId: ev.eventId, href: ev.href, status })
  bumpExternal()
}

// ---------- Обновление списков ----------

const listeners = new Set<() => void>()
/** Перечитать внешние события (после подключения, ответа на приглашение…) */
export function bumpExternal(): void {
  for (const l of listeners) l()
}

const REFRESH_MS = 3 * 60_000
const cache = new Map<string, { events: ExtEvent[]; errors: { provider: ExtProvider; message: string }[] }>()

/** События внешних календарей за [from, to) (локальные даты) */
export function useExternalEvents(from: Date, to: Date, enabled: boolean) {
  const key = `${from.getTime()}-${to.getTime()}`
  const [state, setState] = useState(() => cache.get(key) ?? { events: [] as ExtEvent[], errors: [] as { provider: ExtProvider; message: string }[] })
  const [tick, setTick] = useState(0)
  const keyRef = useRef(key)
  keyRef.current = key

  useEffect(() => {
    if (!enabled) return
    const bump = () => setTick((t) => t + 1)
    listeners.add(bump)
    // В фоновой вкладке не опрашиваем: при возврате обновит onVis
    const t = setInterval(() => document.visibilityState === 'visible' && bump(), REFRESH_MS)
    const onVis = () => document.visibilityState === 'visible' && bump()
    document.addEventListener('visibilitychange', onVis)
    return () => {
      listeners.delete(bump)
      clearInterval(t)
      document.removeEventListener('visibilitychange', onVis)
    }
  }, [enabled])

  useEffect(() => {
    if (!enabled) return setState({ events: [], errors: [] })
    const cached = cache.get(key)
    if (cached) setState(cached)
    // Листание недель и повторные обновления: прошлый запрос обрываем — его
    // ответ уже не нужен (и не перезапишет более свежий)
    const ctrl = new AbortController()
    const q = new URLSearchParams({ from: from.toISOString(), to: to.toISOString() })
    api<{ events: ExtEvent[]; errors: { provider: ExtProvider; message: string }[] }>(`/cal/events?${q}`, undefined, ctrl.signal)
      .then((r) => {
        if (ctrl.signal.aborted) return
        cache.set(key, r)
        if (keyRef.current === key) setState(r)
      })
      .catch(() => {
        /* нет связи — показываем, что было */
      })
    return () => ctrl.abort()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, enabled, tick])

  return state
}

// ---------- Событие → «карточка» календаря ----------

export const EXT_PREFIX = 'ext:'

const pad = (n: number) => String(n).padStart(2, '0')
const hhmm = (d: Date) => `${pad(d.getHours())}:${pad(d.getMinutes())}`

function addDayKey(key: string, n: number): string {
  const [y, m, d] = key.split('-').map(Number)
  return toDateKey(new Date(y, m - 1, d + n))
}

/** Дата и время события по-местному: для календаря и задачи */
export function extTiming(e: ExtEvent): { date: string; endDate?: string; start?: string; durationMin?: number } {
  if (e.allDay) {
    const last = addDayKey(e.end, -1)
    return { date: e.start, ...(last > e.start ? { endDate: last } : {}) }
  }
  const s = new Date(e.start)
  const en = new Date(e.end)
  const date = toDateKey(s)
  const lastKey = toDateKey(new Date(en.getTime() - 1))
  // Сутки и больше — показываем как многодневное
  if (en.getTime() - s.getTime() >= 24 * 3600_000) return { date, ...(lastKey > date ? { endDate: lastKey } : {}) }
  const midnight = new Date(s.getFullYear(), s.getMonth(), s.getDate() + 1).getTime()
  const dur = Math.round((Math.min(en.getTime(), midnight) - s.getTime()) / 60000)
  return { date, start: hhmm(s), durationMin: Math.max(15, dur) }
}

/** Псевдо-карточка для сетки календаря (не сохраняется) */
export function extToCard(e: ExtEvent): Card {
  return {
    id: EXT_PREFIX + e.id,
    title: e.title || '(без названия)',
    kind: 'meeting',
    boardId: '',
    description: '',
    columnId: '',
    assigneeIds: [],
    checklist: [],
    attachments: [],
    createdAt: e.updated || '',
    updatedAt: e.updated || '',
    ...extTiming(e),
  }
}

/** Подпись времени события: «ср, 10 декабря, 10:00–11:00» */
export function extWhen(e: ExtEvent): string {
  const dayFmt = (d: Date) => d.toLocaleDateString('ru-RU', { weekday: 'short', day: 'numeric', month: 'long' })
  if (e.allDay) {
    const [y, m, d] = e.start.split('-').map(Number)
    const s = new Date(y, m - 1, d)
    const last = addDayKey(e.end, -1)
    if (last <= e.start) return `${dayFmt(s)}, весь день`
    const [y2, m2, d2] = last.split('-').map(Number)
    return `${dayFmt(s)} – ${dayFmt(new Date(y2, m2 - 1, d2))}`
  }
  const s = new Date(e.start)
  const en = new Date(e.end)
  if (toDateKey(s) === toDateKey(en) || en.getTime() - s.getTime() < 60_000) return `${dayFmt(s)}, ${hhmm(s)}–${hhmm(en)}`
  return `${dayFmt(s)}, ${hhmm(s)} – ${dayFmt(en)}, ${hhmm(en)}`
}
