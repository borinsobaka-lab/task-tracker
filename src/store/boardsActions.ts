// Доски: у каждой свои этапы (колонки) и задачи; доступ — создатель и отмеченные участники.

import { defaultColumns } from '../merge'
import { nowISO, uid } from '../utils'
import { boardBgKey, legacyBgKey } from '../boardBackgrounds'
import { touch } from './helpers'
import type { StoreCtx } from './context'
import type { BoardActions } from './types'

export function boardsActions(ctx: StoreCtx): BoardActions {
  const { engine, data, identity, visibleBoards } = ctx
  return {
    boards: visibleBoards,
    allBoards: (data.boards ?? []).filter((b) => !b.deleted),
    addBoard: (init) => {
      const ts = nowISO()
      const id = uid()
      engine.update((d) => {
        if (!d.boards) d.boards = []
        d.boards.push({
          id,
          name: init.name.trim() || 'Новая доска',
          ...(init.icon ? { icon: init.icon } : {}),
          ...(init.memberIds.length
            ? { memberIds: [...new Set([...(identity ? [identity.id] : []), ...init.memberIds])] }
            : {}),
          ...(identity ? { createdBy: identity.id } : {}),
          createdAt: ts,
          updatedAt: ts,
        })
        d.columns.push(...defaultColumns(id, ts, () => uid()))
      })
      return id
    },
    updateBoard: (id, patch) =>
      engine.update((d) => {
        const b = d.boards?.find((x) => x.id === id)
        if (!b || b.deleted) return
        if (patch.name !== undefined) b.name = patch.name
        if ('icon' in patch) {
          if (patch.icon) b.icon = patch.icon
          else delete b.icon
        }
        if (patch.automations !== undefined) {
          if (patch.automations.length) b.automations = patch.automations
          else delete b.automations
        }
        if (patch.memberIds !== undefined) {
          if (patch.memberIds.length) b.memberIds = [...patch.memberIds]
          else delete b.memberIds // пустой список = доску видят все
        }
        touch(b)
      }),
    duplicateBoard: (id) => {
      const src = data.boards?.find((b) => b.id === id && !b.deleted)
      if (!src) return undefined
      const ts = nowISO()
      const copyId = uid()
      engine.update((d) => {
        if (!d.boards) d.boards = []
        d.boards.push({
          id: copyId,
          name: `${src.name} (копия)`,
          ...(src.icon ? { icon: src.icon } : {}),
          ...(src.memberIds?.length ? { memberIds: [...src.memberIds] } : {}),
          ...(identity ? { createdBy: identity.id } : {}),
          createdAt: ts,
          updatedAt: ts,
        })
        for (const col of d.columns.filter((c) => c.boardId === id && !c.deleted)) {
          d.columns.push({
            id: uid(),
            title: col.title,
            ...(col.color ? { color: col.color } : {}),
            boardId: copyId,
            cardIds: [],
            createdAt: ts,
            updatedAt: ts,
          })
        }
        const bg = d.boardBackgrounds?.[boardBgKey(id)] ?? d.boardBackgrounds?.[legacyBgKey(id)]
        if (bg) d.boardBackgrounds![boardBgKey(copyId)] = { bg: bg.bg, updatedAt: ts }
      })
      return copyId
    },
    boardBackground: (key) => data.boardBackgrounds?.[key]?.bg,
    setBoardBackground: (key, bg) =>
      engine.update((d) => {
        if (!d.boardBackgrounds) d.boardBackgrounds = {}
        d.boardBackgrounds[key] = { bg, updatedAt: nowISO() }
      }),
    deleteBoard: (id) =>
      engine.update((d) => {
        const b = d.boards?.find((x) => x.id === id)
        if (!b || b.deleted) return
        b.deleted = true
        touch(b)
        for (const col of d.columns) {
          if (col.boardId === id && !col.deleted) {
            col.deleted = true
            col.cardIds = []
            touch(col)
          }
        }
        for (const s of Object.values(d.series ?? {})) {
          if (s.boardId === id && !s.deleted) {
            s.deleted = true
            touch(s)
          }
        }
        for (const n of Object.values(d.notes ?? {})) {
          if (n.boardId === id && !n.deleted) {
            delete n.boardId // заметка остаётся у автора личной
            touch(n)
          }
        }
        for (const c of Object.values(d.cards)) {
          if (c.boardId === id && !c.deleted) {
            c.deleted = true
            touch(c)
            const col = d.columns.find((x) => x.id === c.columnId)
            if (col) {
              col.cardIds = col.cardIds.filter((x) => x !== c.id)
              touch(col)
            }
          }
        }
      }),
    tagOf: (card) => visibleBoards.find((b) => b.id === card.boardId),
  }
}
