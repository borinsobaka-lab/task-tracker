// Доски: у каждой свои этапы (колонки) и задачи; доступ — создатель и отмеченные участники.

import { AUTO_ARCHIVE_DAYS, defaultColumns } from '../merge'
import { nowISO, uid } from '../utils'
import { boardBgKey, legacyBgKey } from '../boardBackgrounds'
import { touch } from './helpers'
import { defaultLabels } from '../labels'
import type { BoardData, BoardLabel, ID } from '../types'
import type { StoreCtx } from './context'
import type { BoardActions } from './types'

export function boardsActions(ctx: StoreCtx): BoardActions {
  const { engine, data, identity, visibleBoards } = ctx
  return {
    boards: visibleBoards,
    allBoards: (data.boards ?? []).filter((b) => !b.deleted),
    saveBoardLabel: (boardId, label) =>
      engine.update((d) => {
        const b = d.boards?.find((x) => x.id === boardId && !x.deleted)
        if (!b) return
        const list = b.labels ?? defaultLabels(boardId)
        const i = list.findIndex((l) => l.id === label.id)
        b.labels = i >= 0 ? list.map((l, k) => (k === i ? { ...label } : l)) : [...list, { ...label }]
        touch(b)
      }),
    removeBoardLabel: (boardId, labelId) =>
      engine.update((d) => {
        const b = d.boards?.find((x) => x.id === boardId && !x.deleted)
        if (!b) return
        b.labels = (b.labels ?? defaultLabels(boardId)).filter((l) => l.id !== labelId)
        touch(b)
        for (const c of Object.values(d.cards)) {
          if (c.boardId === boardId && c.labelIds?.includes(labelId)) {
            c.labelIds = c.labelIds.filter((x) => x !== labelId)
            if (!c.labelIds.length) delete c.labelIds
            touch(c)
          }
        }
      }),
    toggleCardLabel: (cardId, labelId) =>
      engine.update((d) => {
        const c = d.cards[cardId]
        if (!c || c.deleted) return
        ensureLabels(d, c.boardId)
        const has = c.labelIds?.includes(labelId)
        const next = has ? c.labelIds!.filter((x) => x !== labelId) : [...(c.labelIds ?? []), labelId]
        if (next.length) c.labelIds = next
        else delete c.labelIds
        touch(c)
      }),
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
        if (patch.labels !== undefined) b.labels = patch.labels
        if (patch.automations !== undefined) {
          if (patch.automations.length) b.automations = patch.automations
          else delete b.automations
        }
        if (patch.dueRules !== undefined) {
          if (patch.dueRules.length) b.dueRules = patch.dueRules
          else delete b.dueRules
        }
        if (patch.autoArchiveDays !== undefined) {
          if (patch.autoArchiveDays === AUTO_ARCHIVE_DAYS) delete b.autoArchiveDays
          else b.autoArchiveDays = Math.max(0, Math.round(patch.autoArchiveDays))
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
          ...(src.labels?.length ? { labels: src.labels.map((l) => ({ ...l })) } : {}),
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

/** Стандартные метки доски сохраняются в данные при первом использовании */
function ensureLabels(d: BoardData, boardId: ID): BoardLabel[] | undefined {
  const b = d.boards?.find((x) => x.id === boardId && !x.deleted)
  if (!b) return undefined
  if (!b.labels) {
    b.labels = defaultLabels(boardId)
    touch(b)
  }
  return b.labels
}
