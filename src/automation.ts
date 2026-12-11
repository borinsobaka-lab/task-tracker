// Автоматизация досок: правила доски показывают на ней зеркала задач других досок.
// applyAutomations вызывается после каждого изменения (SyncEngine.update) и приводит
// зеркала в соответствие с правилами. Повторный запуск ничего не меняет.

import type { AutomationRule, BoardData, Card, Column, CustomBoard, ID, Mirror } from './types'
import { DONE_STAGE } from './types'
import { nowISO } from './utils'

export const mirrorId = (boardId: ID, cardId: ID): ID => `m:${boardId}:${cardId}`
export const isMirrorId = (id: ID): boolean => id.startsWith('m:')

/** Название этапа для сравнения: без регистра, пробелов по краям, «ё» = «е» */
export const stageKey = (title: string): string => title.trim().toLowerCase().replace(/ё/g, 'е')

interface Wanted {
  boardId: ID
  cardId: ID
  rule: AutomationRule
  key: string
  to: ID
}

/** Ключ этапа задачи для правила; undefined — правило к задаче не относится */
function matchRule(card: Card, col: Column | undefined, map: Map<string, ID>): { key: string; to: ID } | undefined {
  if (!col) return undefined
  if (card.done && map.has(DONE_STAGE)) return { key: DONE_STAGE, to: map.get(DONE_STAGE)! }
  const key = stageKey(col.title)
  const to = map.get(key)
  return to ? { key, to } : undefined
}

/** Задача может отражаться на других досках: обычная, не встреча/блок, не экземпляр серии */
const mirrorable = (c: Card): boolean => !c.deleted && !c.archivedAt && !c.seriesId && c.kind !== 'meeting' && c.kind !== 'block'

/**
 * Правила по сроку: задача получила срок (или срок изменился) в этом изменении и лежит
 * в одном из этапов правила — переносим её в этап назначения. prev — состояние до изменения.
 */
export function applyDueRules(d: BoardData, prev: BoardData): void {
  const boards = (d.boards ?? []).filter((b) => !b.deleted && b.dueRules?.some((r) => r.enabled))
  if (!boards.length) return
  const ts = nowISO()
  for (const board of boards) {
    const cols = d.columns.filter((c) => c.boardId === board.id && !c.deleted)
    for (const rule of board.dueRules!) {
      const to = cols.find((c) => c.id === rule.to)
      if (!rule.enabled || !to) continue
      for (const colId of rule.fromColumnIds) {
        const from = cols.find((c) => c.id === colId)
        if (!from || from.id === to.id) continue
        for (const id of [...from.cardIds]) {
          const card = d.cards[id]
          if (!card || card.deleted || card.done || card.columnId !== from.id || card.kind === 'meeting' || card.kind === 'block') continue
          if (!card.date || (rule.requireTime && !card.start)) continue
          const old = prev.cards[id]
          const hadSame = old && !old.deleted && old.date === card.date && old.start === card.start
          if (hadSame) continue
          from.cardIds = from.cardIds.filter((x) => x !== id)
          from.updatedAt = ts
          to.cardIds.push(id)
          to.updatedAt = ts
          card.columnId = to.id
          card.updatedAt = ts
        }
      }
    }
  }
}

export function applyAutomations(d: BoardData): void {
  const boards = (d.boards ?? []).filter((b) => !b.deleted)
  const hasRules = boards.some((b) => b.automations?.some((r) => r.enabled))
  if (!hasRules && !d.mirrors) return

  const liveCols = new Map(d.columns.filter((c) => !c.deleted).map((c) => [c.id, c]))
  const boardById = new Map(boards.map((b) => [b.id, b]))
  const cards = Object.values(d.cards).filter(mirrorable)

  // Какие зеркала должны быть по включённым правилам (первое подходящее правило доски)
  const wanted = new Map<ID, Wanted>()
  for (const board of boards) {
    for (const rule of board.automations ?? []) {
      if (!rule.enabled) continue
      const sources = rule.sourceBoardIds.length ? new Set(rule.sourceBoardIds) : null
      const map = stageMap(rule, board, liveCols)
      if (map.size === 0) continue
      for (const card of cards) {
        if (card.boardId === board.id || !boardById.has(card.boardId)) continue
        if (sources && !sources.has(card.boardId)) continue
        if (!card.assigneeIds.includes(rule.assigneeId)) continue
        const id = mirrorId(board.id, card.id)
        if (wanted.has(id)) continue
        const m = matchRule(card, liveCols.get(card.columnId), map)
        if (m) wanted.set(id, { boardId: board.id, cardId: card.id, rule, ...m })
      }
    }
  }

  const ts = nowISO()
  const existing: Record<ID, Mirror> = d.mirrors ?? {}
  const touch = (x: { updatedAt: string }) => (x.updatedAt = ts)
  const detach = (m: Mirror) => {
    const col = d.columns.find((c) => c.id === m.columnId)
    if (col?.cardIds.includes(m.id)) {
      col.cardIds = col.cardIds.filter((x) => x !== m.id)
      touch(col)
    }
  }
  const place = (m: Mirror, columnId: ID) => {
    detach(m)
    m.columnId = columnId
    const col = d.columns.find((c) => c.id === columnId)
    if (col && !col.cardIds.includes(m.id)) {
      col.cardIds.push(m.id)
      touch(col)
    }
  }

  // Создать / перенести нужные
  for (const [id, w] of wanted) {
    const m = existing[id]
    if (!m || m.deleted) {
      const fresh: Mirror = { id, cardId: w.cardId, boardId: w.boardId, columnId: w.to, ruleId: w.rule.id, srcKey: w.key, createdAt: m?.createdAt ?? ts, updatedAt: ts }
      if (!d.mirrors) d.mirrors = {}
      d.mirrors[id] = fresh
      place(d.mirrors[id], w.to)
      continue
    }
    // Источник перешёл в другой этап (или зеркало потеряло этап) — переносим
    if (m.srcKey !== w.key || !liveCols.has(m.columnId)) {
      place(m, w.to)
      m.srcKey = w.key
      m.ruleId = w.rule.id
      touch(m)
    }
  }

  // Остальные живые зеркала: убрать или оставить
  for (const m of Object.values(d.mirrors ?? {})) {
    if (m.deleted || wanted.has(m.id)) continue
    const card = d.cards[m.cardId]
    const board = boardById.get(m.boardId)
    const rule = board?.automations?.find((r) => r.id === m.ruleId)
    const gone = !card || !mirrorable(card) || !board || card.boardId === m.boardId || !rule || !boardById.has(card.boardId)
    // Выполненная задача, чьё зеркало лежит в «Готово» этой доски, не исчезает,
    // даже если для её этапа нет соответствия
    const doneHere = !gone && card.done && card.assigneeIds.includes(rule.assigneeId) && isLastColumn(d, m.columnId, m.boardId)
    // Зеркало само отправило задачу в этот этап обратным соответствием — остаётся, где лежит
    if (!gone && rule.enabled && card.assigneeIds.includes(rule.assigneeId) && placedByBack(rule, m, liveCols.get(card.columnId))) continue
    if (gone || (rule.enabled && rule.onUnmatch === 'remove' && !doneHere)) {
      detach(m)
      m.deleted = true
      touch(m)
    } else if (rule.enabled && m.srcKey !== '') {
      // Оставили на месте; вернётся в этап с соответствием — снова перенесём
      m.srcKey = ''
      touch(m)
    }
  }
}

/** Соответствия этапов правила: ключ этапа источника → живой этап доски */
function stageMap(rule: AutomationRule, board: CustomBoard, liveCols: Map<ID, Column>): Map<string, ID> {
  const map = new Map<string, ID>()
  for (const s of rule.stages) {
    const col = liveCols.get(s.to)
    if (!col || col.boardId !== board.id || !s.from) continue
    const key = s.from === DONE_STAGE ? DONE_STAGE : stageKey(s.from)
    if (!map.has(key)) map.set(key, s.to)
  }
  return map
}

/** Крайний правый этап доски — «Готово» */
function isLastColumn(d: BoardData, columnId: ID, boardId: ID): boolean {
  const cols = d.columns.filter((c) => c.boardId === boardId && !c.deleted)
  return cols.length > 1 && cols[cols.length - 1].id === columnId
}

/** Зеркало лежит в этапе, обратное соответствие которого ведёт как раз в этап задачи */
function placedByBack(rule: AutomationRule, m: Mirror, srcCol: Column | undefined): boolean {
  return !!srcCol && !!rule.back?.some((b) => b.from === m.columnId && stageKey(b.to) === stageKey(srcCol.title))
}

function ruleOf(d: BoardData, m: Mirror): { rule: AutomationRule; board: CustomBoard } | undefined {
  const board = d.boards?.find((b) => b.id === m.boardId && !b.deleted)
  const rule = board?.automations?.find((r) => r.id === m.ruleId)
  return board && rule ? { rule, board } : undefined
}

/**
 * Обратная синхронизация: этап исходной доски, куда переезжает задача, когда её зеркало
 * перенесли в этап `columnId` своей доски. undefined — соответствия нет.
 */
export function backTarget(d: BoardData, m: Mirror, columnId: ID): Column | undefined {
  const r = ruleOf(d, m)
  const card = d.cards[m.cardId]
  if (!r?.rule.enabled || !card) return undefined
  const b = r.rule.back?.find((x) => x.from === columnId && x.to)
  if (!b) return undefined
  return d.columns.find((c) => c.boardId === card.boardId && !c.deleted && stageKey(c.title) === stageKey(b.to))
}

/** Задача сдвинута через зеркало: запоминаем её новый этап, чтобы правило не перекинуло зеркало */
export function settleMirror(d: BoardData, m: Mirror): void {
  const r = ruleOf(d, m)
  const card = d.cards[m.cardId]
  const col = card && d.columns.find((c) => c.id === card.columnId && !c.deleted)
  if (!r || !col) return
  const liveCols = new Map(d.columns.filter((c) => !c.deleted).map((c) => [c.id, c]))
  m.srcKey = matchRule(card, col, stageMap(r.rule, r.board, liveCols))?.key ?? stageKey(col.title)
}
