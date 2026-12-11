// История задачи (как «Действия» в Trello): кто и когда создал задачу, сменил
// этап, отметил выполненной, назначил участников, поменял срок, название,
// описание, доску, метки, прикрепил файл. Записывается рядом с уведомлениями —
// сравнением данных до и после изменения (SyncEngine.update).

import type { BoardData, Card, CardEvent, CardEventKind, ID, Via } from './types'
import { fmtDayMonth, parseDateKey, uid } from './utils'

/** Сколько записей хранить у задачи */
const MAX_EVENTS = 150
/** Правки одного поля одним человеком подряд в пределах этого окна — одна запись */
const COALESCE_MS = 15 * 60 * 1000
const COALESCED: CardEventKind[] = ['description', 'title', 'date', 'labels']

function colTitle(d: BoardData, id: ID): string {
  return d.columns.find((c) => c.id === id)?.title ?? '—'
}

function boardName(d: BoardData, id: ID): string {
  return d.boards?.find((b) => b.id === id)?.name ?? '—'
}

export function dateText(c: Pick<Card, 'date' | 'endDate' | 'start'>): string {
  if (!c.date) return ''
  let s = fmtDayMonth(parseDateKey(c.date))
  if (c.endDate) s += ` – ${fmtDayMonth(parseDateKey(c.endDate))}`
  if (c.start) s += ` в ${c.start}`
  return s
}

const same = (a: ID[] | undefined, b: ID[] | undefined) => (a ?? []).join() === (b ?? []).join()

export function recordHistory(prev: BoardData, next: BoardData, draft: BoardData, actorId: ID | null, ts: string, via?: Via): void {
  for (const [id, n] of Object.entries(next.cards)) {
    const p = prev.cards[id]
    if (n === p || n.deleted) continue
    const events: Omit<CardEvent, 'id' | 'at'>[] = []
    const add = (kind: CardEventKind, extra: Partial<CardEvent> = {}) => events.push({ kind, ...(actorId ? { actorId } : {}), ...(via ? { via } : {}), ...extra })

    if (p?.deleted && p.trashedAt) {
      add('restored')
    } else if (!p || p.deleted) {
      // Экземпляры повторяющихся задач создаются автоматически — без истории
      if (!n.seriesId) add('created', { text: colTitle(next, n.columnId) })
    } else {
      if (n.seriesId && p.columnId === n.columnId && !!p.done === !!n.done) continue // авто-синхронизация серии
      if (p.boardId !== n.boardId) add('board', { text: `${boardName(prev, p.boardId)} → ${boardName(next, n.boardId)}` })
      else if (p.columnId !== n.columnId && !p.archivedAt) add('stage', { text: `${colTitle(prev, p.columnId)} → ${colTitle(next, n.columnId)}` })
      if (!!p.done !== !!n.done) add(n.done ? 'done' : 'undone')
      if (!!p.archivedAt !== !!n.archivedAt) add(n.archivedAt ? 'archived' : 'unarchived')
      // Ассистент не «присоединяется» сам — он добавляет участника
      const self = (m: ID) => m === actorId && !via
      for (const m of n.assigneeIds) if (!p.assigneeIds.includes(m)) add(self(m) ? 'joined' : 'assigned', { memberId: m })
      for (const m of p.assigneeIds) if (!n.assigneeIds.includes(m)) add(self(m) ? 'left' : 'unassigned', { memberId: m })
      if (p.date !== n.date || p.start !== n.start || p.endDate !== n.endDate) add('date', { text: dateText(n) })
      // Название черновика задаётся сразу после создания — это не переименование
      if (p.title !== n.title && p.title.trim()) add('title', { text: n.title.trim() })
      if (p.description !== n.description) add('description')
      if (!same(p.labelIds, n.labelIds)) add('labels')
      if ((p.kind ?? 'task') !== (n.kind ?? 'task')) add('kind', { text: n.kind ?? 'task' })
      const had = new Set(p.attachments.map((a) => a.id))
      for (const a of n.attachments) if (!had.has(a.id)) add('attachment', { text: a.name })
    }
    if (!events.length) continue

    const card = draft.cards[id]
    const list = (card.history ??= [])
    const now = Date.parse(ts)
    for (const e of events) {
      const last = list[list.length - 1]
      if (last && COALESCED.includes(e.kind) && last.kind === e.kind && last.actorId === e.actorId && last.via === e.via && now - Date.parse(last.at) < COALESCE_MS) {
        if (e.text !== undefined) last.text = e.text
        last.at = ts
        continue
      }
      list.push({ id: uid(), ...e, at: ts })
    }
    if (list.length > MAX_EVENTS) list.splice(0, list.length - MAX_EVENTS)
  }
}

/** Слияние истории двух версий задачи — объединение по id, по времени */
export function mergeHistory(a: CardEvent[] | undefined, b: CardEvent[] | undefined): CardEvent[] | undefined {
  if (!a?.length) return b
  if (!b?.length) return a
  const byId = new Map<ID, CardEvent>()
  for (const e of [...a, ...b]) {
    const x = byId.get(e.id)
    if (!x || e.at > x.at) byId.set(e.id, e)
  }
  return [...byId.values()].sort((x, y) => x.at.localeCompare(y.at)).slice(-MAX_EVENTS)
}
