// Этапы (колонки) доски.

import type { Card } from '../types'
import { nowISO, uid } from '../utils'
import { touch } from './helpers'
import type { StoreCtx } from './context'
import type { ColumnActions } from './types'

export function columnsActions(ctx: StoreCtx): ColumnActions {
  const { engine, liveColumns, identity } = ctx
  return {
    columnsOf: (boardId) => liveColumns.filter((c) => c.boardId === boardId),
    addColumn: (boardId, title) => {
      const id = uid()
      engine.update((d) => {
        const ts = nowISO()
        const col = { id, title: title.trim() || 'Новый этап', cardIds: [], boardId, createdAt: ts, updatedAt: ts }
        // Крайний правый этап — всегда «Готово»: новый этап встаёт перед ним
        const own = d.columns.filter((c) => c.boardId === boardId && !c.deleted)
        if (own.length > 1) d.columns.splice(d.columns.indexOf(own[own.length - 1]), 0, col)
        else d.columns.push(col)
      })
      return id
    },
    moveColumn: (id, dir) =>
      engine.update((d) => {
        const col = d.columns.find((c) => c.id === id && !c.deleted)
        if (!col) return
        const same = d.columns.filter((c) => c.boardId === col.boardId && !c.deleted)
        const at = same.indexOf(col)
        const other = same[at + dir]
        if (!other) return
        // Меняем местами в общем массиве (порядок колонок доски — порядок в d.columns)
        const i = d.columns.indexOf(col)
        const j = d.columns.indexOf(other)
        d.columns[i] = other
        d.columns[j] = col
        touch(col)
        touch(other)
      }),
    deleteColumn: (id) =>
      engine.update((d) => {
        const col = d.columns.find((c) => c.id === id && !c.deleted)
        if (!col) return
        for (const cardId of col.cardIds) {
          const card = d.cards[cardId]
          if (card && !card.deleted) {
            card.deleted = true
            touch(card)
            // В корзину: 30 дней задачи можно восстановить (в первый этап доски)
            card.trashedAt = card.updatedAt
            if (identity) card.trashedBy = identity.id
          }
        }
        col.deleted = true
        col.cardIds = []
        touch(col)
      }),
    renameColumn: (id, title) =>
      engine.update((d) => {
        const col = d.columns.find((c) => c.id === id)
        if (!col) return
        col.title = title.trim() || col.title
        touch(col)
      }),
    setColumnColor: (id, color) =>
      engine.update((d) => {
        const col = d.columns.find((c) => c.id === id)
        if (!col) return
        if (color) col.color = color
        else delete col.color
        touch(col)
      }),
    sortColumn: (id, by) =>
      engine.update((d) => {
        const col = d.columns.find((c) => c.id === id)
        if (!col) return
        const live = col.cardIds
          .map((cid) => d.cards[cid])
          .filter((c): c is Card => !!c && !c.deleted)
        const dueKey = (c: Card) => (c.date ? `${c.date}T${c.start ?? '99:99'}` : '￿') // без даты — в конец
        live.sort((a, b) => {
          if (by === 'created') return a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id)
          return dueKey(a).localeCompare(dueKey(b)) || a.createdAt.localeCompare(b.createdAt)
        })
        col.cardIds = live.map((c) => c.id)
        touch(col)
      }),
  }
}
