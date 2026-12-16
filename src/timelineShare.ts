// Таймлайн только для просмотра (страница #timeline и виджет на телефоне): данные
// и адрес, откуда их брать. Живая страница берёт задачи у воркера по сессии —
// только с досок вошедшего. Старые одноразовые ссылки (#tl=…) несут снимок в hash.

import { getCachedAuthApi } from './config'

export interface TLMember {
  /** id участника — по нему виджет отбирает «мои» задачи. У старых снимков его нет. */
  id?: string
  name: string
  color: string
}

/** Минимальный снимок задачи для таймлайна (без приватных полей вроде описания). */
export interface TLItem {
  id: string
  title: string
  date: string
  start?: string
  durationMin?: number
  kind?: string // 'meeting' — встреча
  done?: boolean
  /** Цвет приоритета (точка в виджете) */
  priorityColor?: string
  /** Цвет задачи в календаре (hex) — виджет заливает им плашку */
  color?: string
  /** Доска задачи — виджет показывает её иконку */
  boardId?: string
  members: TLMember[]
}

/** Доска в таймлайне: только цвет, буква-заглушка и иконка (без названия) */
export interface TLBoard {
  color: string
  letter: string
  /** Иконка доски: data-URL (PNG 128px). Нет — виджет рисует букву на цвете доски. */
  icon?: string
}

const PREFIX = '#tl='
const LIVE_HASH = '#timeline'

/** Стабильная «живая» ссылка на таймлайн (сам обновляется; задачи видны после входа). */
export function buildLiveTimelineUrl(): string {
  return `${location.origin}${location.pathname}${LIVE_HASH}`
}

/** Это ссылка на живой таймлайн? */
export function isLiveTimelineHash(hash: string): boolean {
  return hash === LIVE_HASH || hash === LIVE_HASH + '/'
}

/**
 * Адрес таймлайна в воркере входа по почте (GET /timeline): задачи только с досок,
 * которые видит вошедший. apiBase — прокси воркера (…/gh) при входе по почте;
 * без него — последний известный адрес воркера. me — кто «я» при входе ключом владельца.
 */
export function timelineApiUrl(apiBase?: string | null, me?: string | null): string | null {
  const base = apiBase ? apiBase.replace(/\/gh\/?$/, '') : getCachedAuthApi()
  if (!base) return null
  return `${base.replace(/\/+$/, '')}/timeline${me ? `?me=${encodeURIComponent(me)}` : ''}`
}

/** UTF-8-safe base64 в hash (устаревший снимок; актуальная ссылка — живая, см. buildLiveTimelineUrl). */
export function buildTimelineUrl(items: TLItem[]): string {
  const json = JSON.stringify(items)
  const b64 = btoa(unescape(encodeURIComponent(json)))
  return `${location.origin}${location.pathname}${PREFIX}${encodeURIComponent(b64)}`
}

/** Достаёт снимок из hash или возвращает null, если это не ссылка-таймлайн. */
export function parseTimelineHash(hash: string): TLItem[] | null {
  if (!hash.startsWith(PREFIX)) return null
  try {
    const b64 = decodeURIComponent(hash.slice(PREFIX.length))
    const json = decodeURIComponent(escape(atob(b64)))
    const data = JSON.parse(json)
    return Array.isArray(data) ? (data as TLItem[]) : null
  } catch {
    return null
  }
}
