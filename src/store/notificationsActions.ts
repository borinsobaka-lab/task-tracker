// Уведомления текущего участника (события задач — см. notifications.ts).

import type { ID } from '../types'
import { nowISO } from '../utils'
import type { StoreCtx } from './context'
import type { NotificationActions } from './types'

export function notificationsActions(ctx: StoreCtx): NotificationActions {
  const { engine, data, identity } = ctx
  const me = identity?.id
  const mine = me
    ? Object.values(data.notifications ?? {})
        .filter((n) => n.recipientIds.includes(me))
        .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
    : []
  // Непрочитанные по задачам — для красной метки на карточке
  const unreadByCard = new Map<ID, number>()
  if (me) for (const n of mine) if (!n.readBy?.includes(me)) unreadByCard.set(n.cardId, (unreadByCard.get(n.cardId) ?? 0) + 1)
  const markRead = (pick: (n: { id: ID; cardId: ID }) => boolean) => {
    if (!me) return
    const ts = nowISO()
    engine.update((d) => {
      for (const n of Object.values(d.notifications ?? {})) {
        if (!n.recipientIds.includes(me) || n.readBy?.includes(me) || !pick(n)) continue
        n.readBy = [...(n.readBy ?? []), me]
        n.updatedAt = ts
      }
    })
  }
  return {
    notifications: mine,
    unreadForCard: (cardId) => unreadByCard.get(cardId) ?? 0,
    markCardNotificationsRead: (cardId) => {
      if (unreadByCard.get(cardId)) markRead((n) => n.cardId === cardId)
    },
    unreadCount: me ? mine.filter((n) => !n.readBy?.includes(me)).length : 0,
    isRead: (n) => !!me && !!n.readBy?.includes(me),
    markNotificationsRead: (ids: ID[] | 'all') => markRead((n) => ids === 'all' || ids.includes(n.id)),
  }
}
