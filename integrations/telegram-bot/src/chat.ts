// Чистая логика чата (без Cloudflare-зависимостей — её проверяют тесты).

import type { Turn } from './assistant.ts'

export interface Pending { text: string; fwd: boolean }

/** Пауза перед ответом: пересланные часто идут пачкой — ждём дольше. */
export const DELAY_FORWARDED_MS = 5000
export const DELAY_TEXT_MS = 2500

export function batchDelay(buf: Pending[]): number {
  return buf.some((p) => p.fwd) ? DELAY_FORWARDED_MS : DELAY_TEXT_MS
}

const HISTORY_TURNS = 40
const HISTORY_MAX_AGE_MS = 3 * 86400_000

/** Старое и лишнее из истории убираем: держим последние ходы за 3 дня. */
export function trimHistory(h: Turn[], now: number): Turn[] {
  const fresh = h.filter((t) => now - t.at < HISTORY_MAX_AGE_MS)
  let out = fresh.slice(-HISTORY_TURNS)
  while (out.length && out[0].role !== 'user') out = out.slice(1)
  return out
}

const DAYS = ['вс', 'пн', 'вт', 'ср', 'чт', 'пт', 'сб']

/** «2026-12-11, чт, 14:05» в часовом поясе пользователя. */
export function nowLabel(now: number, offsetMin: number): string {
  const d = new Date(now + offsetMin * 60_000)
  return `${d.toISOString().slice(0, 10)}, ${DAYS[d.getUTCDay()]}, ${d.toISOString().slice(11, 16)}`
}

export function composeUserText(buf: Pending[], now: number, offsetMin: number): string {
  const head = `[Сейчас в Тбилиси: ${nowLabel(now, offsetMin)}]`
  return [head, ...buf.map((p) => p.text)].join('\n\n')
}
