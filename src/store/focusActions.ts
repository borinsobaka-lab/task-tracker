// Фокус-таймер: отрезки работы (помидоры) текущего участника.

import type { FocusSession, ID } from '../types'
import { nowISO } from '../utils'
import type { StoreCtx } from './context'
import type { FocusActions } from './types'

export function focusActions(ctx: StoreCtx): FocusActions {
  const { engine, data, identity } = ctx
  const me = identity?.id
  const live = Object.values(data.focus ?? {}).filter((f) => !f.deleted)
  const mine = me ? live.filter((f) => f.memberId === me).sort((a, b) => b.start.localeCompare(a.start)) : []
  let byCard: Map<ID, { minutes: number; pomos: number }> | null = null
  return {
    focusSessions: mine,
    addFocusSession: (s) => {
      if (!me) return
      engine.update(
        (d) => {
          if (d.focus?.[s.id]) return // тот же отрезок уже записала другая вкладка
          const title = s.cardId ? d.cards[s.cardId]?.title.trim() : undefined
          const rec: FocusSession = { ...s, memberId: me, ...(title ? { title } : {}), updatedAt: nowISO() }
          ;(d.focus ??= {})[s.id] = rec
        },
        { quiet: true },
      )
    },
    focusLive: me ? data.focusLive?.[me] : undefined,
    setFocusLive: (live) => {
      if (!me) return
      engine.update(
        (d) => {
          const cur = d.focusLive?.[me]
          if (cur && cur.at >= live.at) return
          ;(d.focusLive ??= {})[me] = { ...live, updatedAt: new Date(live.at).toISOString() }
        },
        { quiet: true },
      )
    },
    deleteFocusSession: (id) =>
      engine.update((d) => {
        const f = d.focus?.[id]
        if (!f || f.memberId !== me) return
        f.deleted = true
        f.updatedAt = nowISO()
      }),
    focusOfCard: (cardId) => {
      if (!byCard) {
        byCard = new Map()
        for (const f of live) {
          if (!f.cardId) continue
          const x = byCard.get(f.cardId) ?? { minutes: 0, pomos: 0 }
          x.minutes += f.minutes
          if (f.full) x.pomos++
          byCard.set(f.cardId, x)
        }
      }
      return byCard.get(cardId) ?? { minutes: 0, pomos: 0 }
    },
  }
}
