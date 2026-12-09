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
  return {
    notifications: mine,
    unreadCount: me ? mine.filter((n) => !n.readBy?.includes(me)).length : 0,
    isRead: (n) => !!me && !!n.readBy?.includes(me),
    markNotificationsRead: (ids: ID[] | 'all') => {
      if (!me) return
      const ts = nowISO()
      engine.update((d) => {
        for (const n of Object.values(d.notifications ?? {})) {
          if (!n.recipientIds.includes(me) || n.readBy?.includes(me)) continue
          if (ids !== 'all' && !ids.includes(n.id)) continue
          n.readBy = [...(n.readBy ?? []), me]
          n.updatedAt = ts
        }
      })
    },
  }
}
