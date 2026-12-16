// Прогноз повторений: в данных у серии хранится только один активный экземпляр
// (следующий создаётся при выполнении текущего), поэтому последующие даты
// показываем полупрозрачными карточками по правилу серии на все видимые дни после
// последнего экземпляра. Встречи сюда не входят — их экземпляры создаются заранее.

import type { Card, ID, Series } from '../../types'
import { dateMatchesRule } from '../../recurrence'

export interface Projection {
  cards: Card[]
  /** id прогнозной карточки → id реального экземпляра */
  source: Map<ID, ID>
}

export function projectRecurring(
  cards: Card[],
  seriesById: (id: ID) => Series | undefined,
  dayKeys: string[],
  todayKey: string,
): Projection {
  const source = new Map<ID, ID>()
  const projected: Card[] = []
  const bySeries = new Map<ID, Card[]>()
  for (const c of cards) {
    if (!c.seriesId || c.kind === 'meeting' || !c.date) continue
    const arr = bySeries.get(c.seriesId)
    if (arr) arr.push(c)
    else bySeries.set(c.seriesId, [c])
  }
  for (const [sid, insts] of bySeries) {
    const s = seriesById(sid)
    if (!s || s.deleted || s.kind === 'meeting') continue
    // Шаблон — активный (невыполненный) экземпляр, иначе самый поздний
    const sorted = insts.slice().sort((a, b) => a.date!.localeCompare(b.date!))
    const tpl = sorted.filter((c) => !c.done).pop() ?? sorted[sorted.length - 1]
    const lastKey = sorted[sorted.length - 1].date!
    const taken = new Set(insts.map((c) => c.date!))
    const ex = new Set(s.exdates ?? [])
    for (const key of dayKeys) {
      if (taken.has(key) || ex.has(key)) continue
      // Задача — только вперёд (после последнего экземпляра); событие не выполняется,
      // поэтому показываем его и на прошедших днях («Завтрак» был и вчера)
      const ahead = key > lastKey && key >= todayKey
      const before = s.kind === 'block' && key < todayKey
      if (!ahead && !before) continue
      if (!dateMatchesRule(key, s.rule)) continue
      const id = `proj:${sid}:${key}`
      const p: Card = { ...tpl, id, date: key, done: false, checklist: [], attachments: [] }
      delete p.endDate
      projected.push(p)
      source.set(id, tpl.id)
    }
  }
  return { cards: projected, source }
}
