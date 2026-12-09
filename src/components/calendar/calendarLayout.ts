// Геометрия и форматирование недельного календаря: константы сетки,
// раскладка пересекающихся блоков, подписи времени и диапазона.

import type { Card } from '../../types'
import { clamp, fmtDayMonth, minToTime, timeToMin } from '../../utils'

export const HOUR_H = 48 // высота часа, px (синхронизировано с calendar.css)
export const SNAP = 30 // шаг привязки, минут
export const DAY_MIN = 24 * 60

/** Минуты от начала сетки по экранной координате Y */
export function yToMin(grid: HTMLElement, y: number): number {
  return ((y - grid.getBoundingClientRect().top) / HOUR_H) * 60
}

// ---------- Раскладка пересекающихся блоков ----------

export interface LaidEvent {
  card: Card
  startMin: number
  endMin: number // для геометрии (мин. 30 минут высоты)
  col: number
  cols: number
}

export function layoutDay(cards: Card[]): LaidEvent[] {
  const evs: LaidEvent[] = cards
    .map((card) => {
      const startMin = clamp(timeToMin(card.start!), 0, DAY_MIN - 1)
      const endMin = Math.min(DAY_MIN, startMin + Math.max(SNAP, card.durationMin ?? 60))
      return { card, startMin, endMin, col: 0, cols: 1 }
    })
    .sort((a, b) => a.startMin - b.startMin || b.endMin - a.endMin || a.card.id.localeCompare(b.card.id))

  // Простые кластеры: события, связанные пересечением, делят ширину поровну
  let clusterFrom = 0
  let clusterEnd = -1
  const colEnds: number[] = []
  const finalize = (to: number) => {
    for (let i = clusterFrom; i < to; i++) evs[i].cols = colEnds.length
  }
  evs.forEach((ev, i) => {
    if (colEnds.length > 0 && ev.startMin >= clusterEnd) {
      finalize(i)
      clusterFrom = i
      colEnds.length = 0
    }
    let col = colEnds.findIndex((end) => end <= ev.startMin)
    if (col === -1) {
      col = colEnds.length
      colEnds.push(ev.endMin)
    } else {
      colEnds[col] = ev.endMin
    }
    ev.col = col
    clusterEnd = Math.max(clusterEnd, ev.endMin)
  })
  finalize(evs.length)
  return evs
}

// ---------- Форматирование ----------

/** Конец интервала: 1440 показываем как «24:00» */
function fmtEnd(min: number): string {
  return min >= DAY_MIN ? '24:00' : minToTime(min)
}

export function timeRange(startMin: number, endMin: number): string {
  return `${minToTime(startMin)} – ${fmtEnd(endMin)}`
}

export function rangeTitle(start: Date, end: Date): string {
  // Год не показываем — только число и месяц.
  if (start.getMonth() !== end.getMonth() || start.getFullYear() !== end.getFullYear())
    return `${fmtDayMonth(start)} – ${fmtDayMonth(end)}`
  return `${start.getDate()} – ${fmtDayMonth(end)}`
}
