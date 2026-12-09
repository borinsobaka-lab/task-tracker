// Колокольчик в шапке: число непрочитанных и список уведомлений.
// Клик по уведомлению открывает задачу и отмечает его прочитанным.

import { useBoard } from '../../store'
import type { AppNotification, ID } from '../../types'
import { describeNotification } from '../../notifications'
import { IcoBell } from '../../icons'
import { Avatar } from '../Avatar'
import { Button, IconButton, Popover, useAnchoredPopover } from '../../ui'
import { fmtAgo } from './format'
import './notifications.css'

const WIDTH = 380

export function NotificationBell({ onOpenCard }: { onOpenCard: (id: ID) => void }) {
  const store = useBoard()
  const pop = useAnchoredPopover(WIDTH)
  const unread = store.unreadCount
  const list = store.notifications.slice(0, 100)

  const open = (n: AppNotification) => {
    if (!store.isRead(n)) store.markNotificationsRead([n.id])
    pop.close()
    onOpenCard(n.cardId)
  }

  return (
    <span className="notif-bell">
      <IconButton
        ref={pop.anchorRef}
        icon={IcoBell}
        size={20}
        label={unread ? `Уведомления: ${unread} новых` : 'Уведомления'}
        onClick={pop.toggle}
        aria-expanded={pop.isOpen}
      />
      {unread > 0 && <span className="notif-badge" aria-hidden>{unread > 99 ? '99+' : unread}</span>}
      {pop.pos && (
        <Popover ref={pop.panelRef} pos={pop.pos} className="notif-panel" role="dialog" style={{ width: WIDTH }}>
          <div className="notif-panel-head">
            <span className="notif-panel-title">Уведомления</span>
            {unread > 0 && (
              <Button variant="ghost" size="sm" onClick={() => store.markNotificationsRead('all')}>
                Прочитать все
              </Button>
            )}
          </div>
          <div className="notif-list">
            {list.length === 0 ? (
              <div className="notif-empty muted">Пока ничего нет. Здесь появятся события задач, где вы ответственный, и упоминания.</div>
            ) : (
              list.map((n) => <NotificationRow key={n.id} n={n} onClick={() => open(n)} />)
            )}
          </div>
        </Popover>
      )}
    </span>
  )
}

function NotificationRow({ n, onClick }: { n: AppNotification; onClick: () => void }) {
  const store = useBoard()
  const actor = store.data.members.find((m) => m.id === n.actorId)
  const card = store.data.cards[n.cardId]
  const unread = !store.isRead(n)
  const title = card && !card.deleted ? card.title.trim() || n.cardTitle : n.cardTitle
  return (
    <button type="button" className={'notif-row' + (unread ? ' unread' : '')} onClick={onClick}>
      <span className="notif-row-avatar">{actor ? <Avatar member={actor} size="sm" /> : <span className="notif-row-sys"><IcoBell size={16} /></span>}</span>
      <span className="notif-row-body">
        <span className="notif-row-line">
          {actor && <b>{actor.name} </b>}
          {describeNotification(n, card?.kind === 'meeting')}
        </span>
        <span className="notif-row-card">{title || 'Без названия'}</span>
        {n.text && <span className="notif-row-text">{n.text}</span>}
        <span className="notif-row-time">{fmtAgo(n.updatedAt)}</span>
      </span>
      {unread && <span className="notif-row-dot" aria-label="Новое" />}
    </button>
  )
}
